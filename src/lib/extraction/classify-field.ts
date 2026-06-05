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
const CURRENCY_RE = /[\p{Sc}]\s?[\d.,]+/u

/**
 * Rating pattern: "N.N out of N stars" or "N out of N stars".
 */
const RATING_RE = /^[\d.]+\s+out\s+of\s+\d+\s+stars?$/i

/**
 * Bare numeric rating: a single decimal number in the 0–5 range with exactly
 * one decimal digit (e.g. "4.7", "3.9"). Used on plainer sites that do not
 * include the "out of N stars" phrase.
 */
const BARE_RATING_RE = /^[0-5]\.\d$/

/**
 * Review-count pattern: a standalone number (possibly with grouping separators).
 * Requires at least 2 digits (bare single digit "1", "2" from rank badges must
 * not be misclassified), or grouping separators present (e.g. "1,634").
 */
const REVIEW_COUNT_RE = /^\d{1,3}([.,]\d{3})+$|^\d{2,}$/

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
 */
const PRICE_TAIL_RE = /^[\d,]+\.$/
const PRICE_FRAC_RE = /^\d{2}$/

/**
 * Classifies a single leaf's text into a FieldKind, or returns null if the leaf
 * is a junk fragment and should be discarded entirely.
 *
 * Returns null  → discard (fragment, noise)
 * Returns "text" → unknown, keep as fallback
 */
export function classifyLeaf(text: string): FieldKind | null {
  // Drop pure non-alphanumeric junk
  if (JUNK_RE.test(text)) return null

  // Drop price-tail fragments
  if (PRICE_TAIL_RE.test(text)) return null

  // Drop bare two-digit fractions that look like ".00" tails
  if (PRICE_FRAC_RE.test(text) && !CURRENCY_RE.test(text)) return null

  // Rating: "N.N out of N stars" phrase or bare decimal in the 0–5 range
  if (RATING_RE.test(text)) return "rating"
  if (BARE_RATING_RE.test(text)) return "rating"

  // Bought/sold signal
  if (BOUGHT_RE.test(text)) return "bought"

  // Currency → price candidate (caller resolves primary vs list_price)
  if (CURRENCY_RE.test(text)) return "price"

  // Review count (standalone number) — only meaningful after rating context;
  // the caller is responsible for assigning "review_count" based on position
  if (REVIEW_COUNT_RE.test(text)) return "review_count"

  // Minimum signal: must contain at least one letter (drops "6K+" alone, "#1",
  // pure numeric fragments)
  if (!/\p{L}/u.test(text)) return null

  return "text"
}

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
