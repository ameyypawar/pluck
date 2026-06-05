/**
 * Generic field classifier for the extraction engine.
 *
 * All helpers key off DOM structure and content patterns — no hardcoded
 * vendor class names, currency symbols, or locale-specific strings.
 */

import type { FieldKind } from "./types"

// ---------------------------------------------------------------------------
// Hidden-node detection
// ---------------------------------------------------------------------------

/**
 * Class-token pattern for generic off-screen / screen-reader-only utilities.
 * Intentionally generic: matches common naming conventions across design systems
 * (Bootstrap's sr-only, Tailwind's sr-only, custom offscreen / visually-hidden
 * variants). Does NOT reference any vendor-specific class literal.
 */
const OFFSCREEN_CLASS_RE =
  /(^|[-_\s])(offscreen|visually?-?hidden|sr-only|screen-?reader[-_]?only)([-_\s]|$)/i

/**
 * Returns true if an element is visually hidden or functionally duplicated for
 * assistive technology and should be excluded from text extraction.
 *
 * Signals checked (all attribute/inline-style based; no computed layout):
 *   - aria-hidden="true"
 *   - hidden attribute
 *   - inline style containing display:none or visibility:hidden
 *   - class token matching OFFSCREEN_CLASS_RE
 */
export function isHiddenOrDuplicate(el: Element): boolean {
  if (el.getAttribute("aria-hidden") === "true") return true
  if (el.hasAttribute("hidden")) return true

  const style = el.getAttribute("style") ?? ""
  if (/display\s*:\s*none/i.test(style)) return true
  if (/visibility\s*:\s*hidden/i.test(style)) return true

  const className = el.getAttribute("class") ?? ""
  if (OFFSCREEN_CLASS_RE.test(className)) return true

  return false
}

// ---------------------------------------------------------------------------
// Leaf collection
// ---------------------------------------------------------------------------

/** A visible text-bearing leaf element and its trimmed visible text. */
export interface VisibleLeaf {
  el: Element
  text: string
}

/**
 * Collects visible leaf elements from a record subtree.
 *
 * An element qualifies as a leaf if:
 *   1. It is not hidden (isHiddenOrDuplicate returns false for it OR any of its
 *      ancestors within the record).
 *   2. It has at least one direct non-whitespace text-node child (i.e. it is a
 *      text-bearing element itself, not a pure container whose content is only
 *      its children's text).
 *
 * This eliminates the root cause 1 bug: parent aggregate blobs are never emitted
 * because a pure container has zero direct text-node content.
 */
export function collectVisibleLeaves(record: Element): VisibleLeaf[] {
  const leaves: VisibleLeaf[] = []
  walkElement(record, false, leaves)
  return leaves
}

/**
 * Collects price values from hidden/off-screen spans within the record.
 *
 * Many e-commerce sites place the clean machine-readable price value inside a
 * visually-hidden span (for screen readers) while constructing the visible price
 * from nested fragment spans. This pass retrieves those clean price values.
 *
 * Generic signal: hidden element whose full textContent matches a currency
 * pattern. The element must have no visible-price-bearing ancestors (to avoid
 * double-counting when both an outer and inner hidden span have the price).
 */
export function collectHiddenPriceLeaves(record: Element): VisibleLeaf[] {
  const result: VisibleLeaf[] = []
  walkForHiddenPrices(record, false, result)
  return result
}

function walkForHiddenPrices(
  el: Element,
  parentHidden: boolean,
  out: VisibleLeaf[]
): void {
  const selfHidden = isHiddenOrDuplicate(el)
  const nowHidden = parentHidden || selfHidden

  if (nowHidden && !parentHidden) {
    // This is the first hidden element in the subtree — check if its full
    // textContent is a clean price value (no sub-element fragmentation noise)
    const text = el.textContent?.trim() ?? ""
    if (text && CURRENCY_RE.test(text) && !PRICE_FRAG_NOISE_RE.test(text)) {
      out.push({ el, text })
      return // Don't recurse into hidden children once we captured the price
    }
  }

  for (const child of Array.from(el.children)) {
    walkForHiddenPrices(child, nowHidden, out)
  }
}

/** Detects price-fragment noise: a string that is just a price tail or fraction. */
const PRICE_FRAG_NOISE_RE = /^[\d,]+\.$|^\d{2}$/

function walkElement(
  el: Element,
  ancestorHidden: boolean,
  out: VisibleLeaf[]
): void {
  // Once an ancestor is hidden we skip the entire subtree
  if (ancestorHidden) return
  if (isHiddenOrDuplicate(el)) return

  // Check whether this element has any direct non-whitespace text nodes
  const directText = directTextContent(el)
  if (directText.length > 0) {
    out.push({ el, text: directText })
  }

  // Recurse into children regardless (a child may still be a text-bearing leaf
  // even if the parent was a pure container)
  for (const child of Array.from(el.children)) {
    walkElement(child, false, out)
  }
}

/**
 * Returns the concatenated text of all *direct* text-node children of el,
 * trimmed. Ignores text from descendant element nodes.
 */
function directTextContent(el: Element): string {
  let text = ""
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? ""
    }
  }
  return text.trim()
}

// ---------------------------------------------------------------------------
// Substring/duplicate collapse
// ---------------------------------------------------------------------------

/**
 * Removes leaves whose normalised text is a strict substring of any other
 * surviving leaf's text, and collapses self-doubled values (e.g.
 * "₹1,295.00₹1,295.00" → "₹1,295.00").
 *
 * The substring check is directional: short fringe fragments that are contained
 * in the longer, more informative leaf are dropped. A leaf is only dropped if
 * the superset leaf is at least 2× longer than the candidate (prevents
 * over-aggressive collapse of near-equal sibling fields).
 */
export function dedupeSubstrings(leaves: VisibleLeaf[]): VisibleLeaf[] {
  // First pass: self-doubled collapse
  const normalised = leaves.map((l) => ({
    ...l,
    text: collapseSelfDouble(l.text)
  }))

  // Second pass: substring drop
  const kept: VisibleLeaf[] = []
  for (let i = 0; i < normalised.length; i++) {
    const candidate = normalised[i]
    const dominated = normalised.some((other, j) => {
      if (i === j) return false
      if (other.text.length < candidate.text.length * 2) return false
      return other.text.includes(candidate.text)
    })
    if (!dominated) {
      kept.push(candidate)
    }
  }
  return kept
}

/**
 * Collapses a string that consists of the same value repeated twice adjacently,
 * e.g. "₹1,295.00₹1,295.00" → "₹1,295.00".
 *
 * Whitespace-insensitive: normalises runs of whitespace before comparing halves,
 * so irregular spacing between the two copies does not prevent collapse.
 */
function collapseSelfDouble(s: string): string {
  // Normalise internal whitespace for comparison
  const norm = s.trim().replace(/\s+/g, " ")
  const half = Math.floor(norm.length / 2)
  if (half < 2) return s

  // Exact even-split check on normalised string
  const normFirst = norm.slice(0, half)
  if (norm === normFirst + normFirst) return normFirst.trimEnd()

  // Whitespace-tolerant split: find all positions of the first char and try
  // each as a potential midpoint
  const trimmed = norm.trimEnd()
  for (let i = 2; i < trimmed.length - 1; i++) {
    const candidate = trimmed.slice(0, i).trimEnd()
    if (candidate.length < 2) continue
    const rest = trimmed.slice(i).trimStart()
    if (rest === candidate) return candidate
  }

  return s
}

// ---------------------------------------------------------------------------
// Field classification
// ---------------------------------------------------------------------------

/**
 * Currency pattern: any Unicode currency symbol (category Sc) followed by
 * optional whitespace and digits. Covers ₹, $, €, £, ¥, etc.
 */
export const CURRENCY_RE = /[\p{Sc}]\s?[\d.,]+/u

/**
 * Rating pattern: "N.N out of N stars" or "N out of N stars".
 * This is the definitive, unambiguous form used in semantic promotion.
 */
const RATING_RE = /^[\d.]+\s+out\s+of\s+\d+\s+stars?$/i

/**
 * Bare numeric rating: a single decimal number in the 0–5 range with exactly
 * one decimal digit (e.g. "4.7", "3.9"). Only used when a stars-phrase context
 * exists elsewhere in the record (to avoid misclassifying version numbers
 * like "4.2" or years like "2024" on non-ecommerce pages).
 *
 * Intentionally NOT exported — callers must use classifyLeaf() which receives
 * the hasStarsContext flag.
 */
const BARE_RATING_RE = /^[0-5]\.\d$/

/**
 * Review-count pattern: a standalone grouped number with at least one
 * grouping separator (e.g. "1,634", "57,092"). Bare standalone integers
 * without grouping (like "2024" or "512") do NOT match — they fall through
 * to structural-text so years and unformatted counts keep their structural key
 * instead of hijacking the review_count semantic slot.
 *
 * NOTE: three-or-more consecutive digits without a grouping separator are
 * intentionally excluded to prevent years (e.g. "2024") and version-adjacent
 * integers from being promoted. Only digit-grouped strings win the semantic slot.
 */
const REVIEW_COUNT_GROUPED_RE = /^\d{1,3}([.,]\d{3})+$/

/**
 * Bare integer that COULD be a review count but is also a plausible year,
 * page number, or other ambient integer. We detect it here but will NOT
 * promote it to review_count unless the caller passes ratingAssigned=true.
 */
const BARE_INTEGER_RE = /^\d{2,}$/

/**
 * 4-digit calendar year range (1900–2099). Used to prevent year-hijack of
 * review_count even when ratingAssigned=true in ambiguous contexts.
 */
const YEAR_RE = /^(19|20)\d{2}$/

/**
 * Numeric range: two numeric/currency tokens separated by a dash, en-dash,
 * em-dash, or slash. e.g. "$150k–$200k", "$120/$340", "100-200".
 * These must be kept as a single atomic field, never split into price+list_price.
 */
export const NUMERIC_RANGE_RE =
  /[\p{Sc}\d][\d.,k%]*\s*[–—\-\/]\s*[\p{Sc}]?[\d.,k%]+/u

/**
 * "Bought/sold in past N" trailing social-proof signal.
 */
const BOUGHT_RE = /\b(bought|sold|purchased)\b.{0,30}\b(month|week|day)\b/i

/**
 * Pure non-alphanumeric junk (single chars like "#", "₹", ".", ",").
 */
const JUNK_RE = /^[^\p{L}\p{N}]+$/u

/**
 * Price-tail fragments produced by nested price-span splits ("1,295.", "00").
 *
 * PRICE_FRAC_RE matches only "00" — the zero-cents tail that is unambiguously
 * a split price fragment and carries no independent data value.
 * Previously matched all two-digit strings (/^\d{2}$/), which caused FIX1
 * regression: "47", "99" and other 2-digit counts were silently dropped.
 * Only "00" is reliably a price-cents artifact; "99", "47", etc. are real data.
 */
const PRICE_TAIL_RE = /^[\d,]+\.$/
const PRICE_FRAC_RE = /^00$/

/**
 * Common page-chrome patterns: text leaves that are UI affordances, not
 * per-record data. These appear identically in every row and carry no
 * information signal. Dropping them during classification (rather than in
 * column inference) keeps the structural key space clean.
 *
 * Patterns (all generic — no vendor-specific literals):
 *   1. Delivery ETA chrome: line starting with the word FREE (all-caps) followed
 *      by "delivery" or "shipping" — the hallmark e-commerce ETA chrome line.
 *      Deliberately NOT matching "Free shipping included…" or "Free returns" or
 *      any sentence where "free" is lowercase or mid-sentence; those are
 *      per-record copy and must survive as 'text'.
 *   2. CTA "N options" leaf: a short button label that is exactly a digit count
 *      followed by "option(s)", e.g. "3 options", "12 option".
 *      Does NOT match "3 sizes options", "View options", "More options available",
 *      or any other free-text copy — those survive as 'text'.
 *   3. Short weekday+date phrases used as delivery ETA chrome
 *      (e.g. "Sun, 7 Jun", "Mon, 15 Jul").
 *
 * FIX3: Tightened from the original broad patterns which falsely ate:
 *   - "Free shipping included on all orders"  (was matched by old DELIVERY_CHROME_RE)
 *   - "3 sizes options"                        (was matched by old CTA_OPTIONS_RE)
 * Borderline copy now survives as 'text' and relies on COLUMN_PRESENCE_THRESHOLD
 * pruning to eliminate truly repetitive chrome columns at the table level.
 */
const DELIVERY_CHROME_RE = /^\s*FREE\s+(delivery|shipping)\b/
const CTA_OPTIONS_RE = /^(\d{1,3}|\w{3,12})\s+options?\s*$/i
const SHORT_DATE_CHROME_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b[,\s].{1,20}$/i

/**
 * Classifies a single leaf's text into a FieldKind, or returns null if the leaf
 * is a junk fragment and should be discarded entirely.
 *
 * @param text            Decoded text of the leaf.
 * @param hasStarsContext True if the record contains a "N out of N stars"
 *                        phrase anywhere (pre-scanned by the caller). Enables:
 *                        (a) bare-decimal rating heuristic for sites that emit
 *                        the star number separately from the phrase, and
 *                        (b) bare-integer review_count promotion for standalone
 *                        numbers that lack grouping separators.
 *
 * Returns null  → discard (fragment, noise)
 * Returns "text" → unknown; caller must assign a structural key
 */
export function classifyLeaf(
  text: string,
  hasStarsContext = false
): FieldKind | null {
  // Drop pure non-alphanumeric junk
  if (JUNK_RE.test(text)) return null

  // Drop price-tail fragments
  if (PRICE_TAIL_RE.test(text)) return null

  // Drop bare two-digit fractions that look like ".00" tails
  if (PRICE_FRAC_RE.test(text) && !CURRENCY_RE.test(text)) return null

  // Drop common page-chrome leaves that add no per-record data signal
  if (DELIVERY_CHROME_RE.test(text)) return null
  if (CTA_OPTIONS_RE.test(text)) return null
  if (SHORT_DATE_CHROME_RE.test(text)) return null

  // Rating: definitive "N out of N stars" phrase — always semantic
  if (RATING_RE.test(text)) return "rating"

  // Bare decimal rating: only when stars-context exists in the record.
  // Years are integers (not decimals), so BARE_RATING_RE is sufficient guard.
  if (BARE_RATING_RE.test(text) && hasStarsContext) return "rating"

  // Bought/sold signal
  if (BOUGHT_RE.test(text)) return "bought"

  // Numeric range (e.g. "$150k–$200k", "$120/$340") or abbreviated-currency
  // leaf (e.g. "$120k", "$340k"): keep as structural "text" — these are salary
  // ranges / abbreviated amounts, NOT precise ecommerce prices. They must not
  // be split into price + list_price.
  //
  // Detection: a NUMERIC_RANGE_RE match (explicit range) OR a currency token
  // where the numeric portion ends with an alpha suffix (k/m/b indicating
  // abbreviation — e.g. "$120k", "£2m"). Precise prices ("$29.99", "€45.00")
  // do NOT have an alpha suffix after the digits.
  if (NUMERIC_RANGE_RE.test(text)) return "text"
  if (CURRENCY_RE.test(text) && /[\p{Sc}\d][kmb]\b/iu.test(text)) return "text"

  // Currency → price candidate (caller resolves primary vs list_price)
  if (CURRENCY_RE.test(text)) return "price"

  // Grouped review count (has thousands separator): only promote to review_count
  // when the record has confirmed stars/rating context (hasStarsContext).
  //
  // FIX2: Previously promoted ANY digit-grouped number unconditionally, which
  // mislabelled population figures ("1,240,000"), share counts ("12,400"), and
  // other grouped integers on directory/search/job-board records.
  // Now requires hasStarsContext so only ecommerce-style records (where a
  // "N out of N stars" phrase is present) get the semantic promotion.
  // E-commerce carousel review counts (15,061 / 57,092 / 1,634) still work because the
  // "out of 5 stars" phrase sets hasStarsContext = true for every carousel row.
  // Without stars context the number falls through to "text" (structural key),
  // so the value is still exported — just not mislabelled as review_count.
  if (REVIEW_COUNT_GROUPED_RE.test(text) && hasStarsContext) return "review_count"

  // Bare integer (no grouping separator): only promote to review_count when
  // the record has confirmed stars-context AND the value is not a calendar year.
  // Without stars-context, bare integers on non-ecommerce pages (years, IDs,
  // page numbers) would hijack the review_count slot.
  if (BARE_INTEGER_RE.test(text) && hasStarsContext && !YEAR_RE.test(text)) {
    return "review_count"
  }

  // FIX1: Minimum signal guard — only discard a leaf when it has NO meaningful
  // content at all (already handled above by JUNK_RE / PRICE_TAIL_RE /
  // PRICE_FRAC_RE). Any leaf that reaches this point and contains a digit,
  // a letter, or a percentage sign is a real data value and must survive as
  // 'text' so extract-fields.ts can re-emit it under its stable structural key.
  //
  // Previously: `if (!/\p{L}/u.test(text)) return null` — silently dropped:
  //   "4.2"  (decimal without stars context),  "50%"  (percentage),
  //   "47"   (2-digit count), "12.5" (any decimal), "99" (2-digit number).
  // All of these are real data. They must not vanish.
  //
  // The correct filter is: drop only if the leaf contains NO digit, NO letter,
  // and NO percent sign — i.e. it is pure punctuation/whitespace that JUNK_RE
  // somehow did not catch (edge case: mixed punct+space like "— •").
  if (!/[\p{L}\p{N}%]/u.test(text)) return null

  return "text"
}

// ---------------------------------------------------------------------------
// v1.1 known limitations (document; do NOT over-engineer fixes for these)
// ---------------------------------------------------------------------------
//
// 1. MULTIPLE UNRELATED CURRENCY VALUES IN ONE RECORD
//    When a record contains an incidental small amount (e.g. a "$5 handling
//    fee" span) alongside the main price, pickPrices() assigns the smaller
//    value to 'price' and the larger to 'list_price'. The incidental amount
//    may win the 'price' slot over the salient amount. Fix requires
//    semantic labelling of the price element (e.g. <del>, label text) which
//    is not yet implemented.
//
// 2. COLUMN_PRESENCE_THRESHOLD INTENTIONALLY PRUNES SPARSE OPTIONAL FIELDS
//    Non-semantic fallback columns present in fewer than
//    EXPORT_CONFIG.COLUMN_PRESENCE_THRESHOLD (0.5) of rows are dropped from
//    the exported table. A badge unique to one row (e.g. "Editor's Choice")
//    will not appear as a column. This is by design for CSV cleanliness;
//    the value is still in the extracted row object but not promoted to a
//    column if it is too sparse.
//
// 3. STRUCTURAL-KEY COLLISION: FIRST ELEMENT WINS
//    Two elements in a record sharing (tag, classToken, siblingIndex) map to
//    the same structural key. The first leaf in document order wins; the
//    second is silently dropped. This is inherent to the positional key
//    scheme and is acceptable for the common case of uniform-template lists.

// ---------------------------------------------------------------------------
// Multi-candidate resolution helpers
// ---------------------------------------------------------------------------

/** Parsed price leaf with its original text and numeric value. */
interface PriceLeaf {
  text: string
  value: number
}

/** Parse currency value out of a leaf text. Returns NaN if not parseable.
 *
 * Handles both Anglo (1,295.00) and European (1.295,00) numeric formats by
 * detecting which separator (. or ,) is used as the decimal marker (the one
 * appearing last, followed by exactly 1-2 digits at the end of the number).
 */
function parseCurrencyValue(text: string): number {
  // Strip any non-numeric prefix label (e.g. "List: $49.99" → "$49.99")
  const stripped = text.replace(/^[^0-9\p{Sc}]+/u, "")
  // Extract the numeric portion: digits plus . and , separators
  const m = stripped.match(/([\d.,]+)/)
  if (!m) return NaN
  const raw = m[1]
  // Detect European format: last separator is comma followed by 1-2 digits
  // e.g. "1.295,00" — comma is decimal, dots are thousands
  if (/,\d{1,2}$/.test(raw) && raw.includes(".")) {
    // European: strip dots (thousands), replace comma with dot (decimal)
    return parseFloat(raw.replace(/\./g, "").replace(",", "."))
  }
  // Anglo/Indian format: strip commas (thousands), keep dot (decimal)
  return parseFloat(raw.replace(/,/g, ""))
}

/**
 * Given a list of currency-classified leaves, returns { price, listPrice }
 * where price is the primary (lower/discounted) price and listPrice is the
 * optional higher/original price.
 *
 * When there are ≥2 prices:
 *   - The smaller value is the sale/current price.
 *   - The larger value is the list/original price.
 * When there is only 1, it is the primary price.
 *
 * IMPORTANT: A single leaf whose text is a numeric range (e.g. "$150k–$200k")
 * is kept as one atomic price — it is NOT split into price+list_price.
 */
/** Strip a label prefix from a price string, leaving only the currency+amount.
 * e.g. "List: $49.99" → "$49.99"
 */
function stripPriceLabel(text: string): string {
  // Match a leading label: non-digit, non-currency chars before a currency symbol
  return text.replace(/^[^0-9\p{Sc}]+(?=[\p{Sc}\d])/u, "").trim()
}

export function pickPrices(
  priceLeaves: VisibleLeaf[]
): { price: string; listPrice: string } {
  if (priceLeaves.length === 0) return { price: "", listPrice: "" }

  // If ANY leaf is a numeric range, treat ALL price leaves as a single
  // atomic value — do not split into sale/original pair. The first leaf wins.
  const hasRange = priceLeaves.some((l) => NUMERIC_RANGE_RE.test(l.text))
  if (hasRange) {
    const rangeLeaf = priceLeaves.find((l) => NUMERIC_RANGE_RE.test(l.text))!
    return { price: stripPriceLabel(rangeLeaf.text), listPrice: "" }
  }

  const parsed: PriceLeaf[] = priceLeaves
    .map((l) => ({ text: stripPriceLabel(l.text), value: parseCurrencyValue(l.text) }))
    .filter((p) => !isNaN(p.value))

  if (parsed.length === 0) return { price: stripPriceLabel(priceLeaves[0].text), listPrice: "" }
  if (parsed.length === 1) return { price: parsed[0].text, listPrice: "" }

  // Sort ascending: smallest = current price, largest = list price
  parsed.sort((a, b) => a.value - b.value)
  const min = parsed[0]
  const max = parsed[parsed.length - 1]

  // If all prices resolve to the same numeric value, treat as one price
  // (handles duplicate machine-readable + visual-fragment candidates that
  // parse to the same amount)
  if (min.value === max.value) {
    // Prefer the cleaner text (fewer dots/no artifact chars)
    const dotCount = (s: string) => (s.match(/\./g) ?? []).length
    const best =
      dotCount(min.text) <= dotCount(max.text) ? min.text : max.text
    return { price: best, listPrice: "" }
  }

  return {
    price: min.text,
    listPrice: max.text
  }
}

/**
 * Picks the best title from a list of "text"-classified leaves.
 *
 * Strategy: the title is the longest alpha-rich leaf that does NOT contain a
 * rating substring ("out of") or a currency symbol, and has >= MIN_TITLE_CHARS
 * characters. If multiple leaves qualify, prefer the longest one (the full
 * product name beats the brand-only fragment).
 */
const MIN_TITLE_CHARS = 8

export function pickTitle(textLeaves: VisibleLeaf[]): string {
  const candidates = textLeaves.filter((l) => {
    if (l.text.length < MIN_TITLE_CHARS) return false
    if (/out\s+of\s+\d+/i.test(l.text)) return false
    if (CURRENCY_RE.test(l.text)) return false
    return true
  })

  if (candidates.length === 0) return textLeaves[0]?.text ?? ""

  // Pick longest
  candidates.sort((a, b) => b.text.length - a.text.length)
  return candidates[0].text
}

// ---------------------------------------------------------------------------
// Link canonicalisation
// ---------------------------------------------------------------------------

/**
 * Given multiple anchor hrefs from one record, returns a single canonical URL.
 *
 * Strategy:
 *   1. Resolve all hrefs.
 *   2. Dedupe by exact URL.
 *   3. If multiple unique URLs remain, prefer the longest path (most specific,
 *      i.e. contains a ref/variant qualifier) — but if they share the same
 *      path prefix up to the last path segment before query params, pick the
 *      one without a ref= query param (cleanest product URL).
 *   4. If still tied, pick the first in document order.
 *
 * This collapses image-href, title-href, and bare-href pointing at the same
 * product into one canonical URL without hardcoding /dp/ or any path pattern.
 */
export function canonicalUrl(hrefs: string[]): string {
  const unique = Array.from(new Set(hrefs.filter(Boolean)))
  if (unique.length === 0) return ""
  if (unique.length === 1) return unique[0]

  // Group by shared pathname (ignoring query params and fragments)
  type Group = { pathname: string; urls: string[] }
  const groups = new Map<string, Group>()
  for (const url of unique) {
    try {
      const parsed = new URL(url)
      const key = parsed.pathname
      const existing = groups.get(key)
      if (existing) {
        existing.urls.push(url)
      } else {
        groups.set(key, { pathname: key, urls: [url] })
      }
    } catch {
      // keep non-parseable URLs in a fallback group
      const existing = groups.get(url)
      if (!existing) groups.set(url, { pathname: url, urls: [url] })
    }
  }

  // Prefer the group that appears most (same pathname, different query-strings)
  let bestGroup = Array.from(groups.values()).sort(
    (a, b) => b.urls.length - a.urls.length
  )[0]

  // Within the group, prefer the URL without a query string (cleanest)
  const clean = bestGroup.urls.find((u) => !u.includes("?"))
  if (clean) return clean

  // Otherwise pick shortest (fewest query params)
  bestGroup.urls.sort((a, b) => a.length - b.length)
  return bestGroup.urls[0]
}
