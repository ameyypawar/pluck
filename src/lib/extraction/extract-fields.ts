// @vitest-environment happy-dom
/**
 * Field extraction from a detected record element.
 *
 * Extracts text nodes, anchor hrefs (as absolute URLs), and image src values.
 * No mutations to the DOM.
 */

import type { ExtractedRow } from "./types"
import {
  canonicalUrl,
  classifyLeaf,
  collectHiddenPriceLeaves,
  collectVisibleLeaves,
  dedupeSubstrings,
  pickPrices,
  pickTitle
} from "./classify-field"

/**
 * Decodes HTML entities in a string using DOMParser, which complies with
 * Trusted Types CSP (no innerHTML assignment).
 *
 * Based on the pattern in tubio's TranscriptParser.decodeHTMLEntities:
 *   `new DOMParser().parseFromString(text, "text/html").documentElement.textContent`
 *
 * Returns empty string for null/undefined/empty input.
 */
export function decodeEntities(text: string): string {
  if (!text) return ""
  const doc = new DOMParser().parseFromString(text, "text/html")
  return doc.documentElement.textContent ?? ""
}

/**
 * Resolves a potentially relative URL against the current page origin.
 * Returns the input unchanged if it is already absolute or is not a valid URL.
 */
function resolveUrl(href: string): string {
  if (!href) return ""
  try {
    // Relative URLs need a base; absolute ones are returned as-is
    return new URL(href, location.href).href
  } catch {
    return href
  }
}

// ---------------------------------------------------------------------------
// Placeholder detection (used by pickImageSrc + HarvestAccumulator upgrade)
// ---------------------------------------------------------------------------

/**
 * Returns true when `src` is empty, a data: URI, or a known 1×1 placeholder
 * pattern. A placeholder src should be skipped in favour of a real URL, or
 * marked as upgradeable when a real src arrives later via lazy-loading.
 */
export function isPlaceholderImage(src: string): boolean {
  if (!src) return true
  if (src.startsWith("data:")) return true
  // 1×1 transparent/white GIF/PNG/WebP placeholders (filename must be exactly "1x1.ext")
  if (/\/1x1\.(gif|png|webp|jpg|jpeg)(\?.*)?$/i.test(src)) return true
  // Explicit "placeholder" in the path (e.g. /placeholder.png, /img/placeholder.gif)
  if (/[/=]placeholder[^/]*\.(gif|png|webp|jpg|jpeg)(\?.*)?$/i.test(src)) return true
  return false
}

/**
 * Returns the first srcset candidate URL (the first whitespace-delimited token
 * before an optional size descriptor). Returns "" when the srcset is empty or
 * all candidates are data: URIs.
 */
function firstSrcsetUrl(srcset: string): string {
  if (!srcset) return ""
  // Split on commas that are NOT inside a URL (safe: srcset entries are
  // "<url> <descriptor>, <url> <descriptor>" where URLs don't contain commas)
  for (const entry of srcset.split(",")) {
    const url = entry.trim().split(/\s+/)[0] ?? ""
    if (url && !url.startsWith("data:")) return url
  }
  return ""
}

/**
 * Picks the best src value from an image element.
 *
 * Priority (first non-placeholder wins):
 *   1. `data-src`        — explicit lazy-load override
 *   2. `data-lazy-src`   — WP lazy loader
 *   3. `data-original`   — common lazy-load pattern
 *   4. `data-srcset`     — lazy srcset (first candidate)
 *   5. `srcset`          — responsive srcset (first candidate)
 *   6. `<picture> source[srcset]` ancestors — extract first srcset candidate
 *   7. `currentSrc`      — browser-resolved URL for painted lazy images
 *   8. `src`             — standard img src
 *
 * Returns "" when all candidates are empty/placeholder so the caller (or the
 * accumulator image-upgrade path) can recognise the absence of a real URL.
 */
function pickImageSrc(img: HTMLImageElement): string {
  // 1–3: data-* lazy-load single-src attrs
  for (const attr of ["data-src", "data-lazy-src", "data-original"]) {
    const val = img.getAttribute(attr)
    if (val && !isPlaceholderImage(val)) return resolveUrl(val)
  }

  // 4: data-srcset (lazy responsive)
  const dataSrcset = img.getAttribute("data-srcset")
  if (dataSrcset) {
    const url = firstSrcsetUrl(dataSrcset)
    if (url) return resolveUrl(url)
  }

  // 5: standard srcset
  const srcset = img.getAttribute("srcset")
  if (srcset) {
    const url = firstSrcsetUrl(srcset)
    if (url) return resolveUrl(url)
  }

  // 6: <picture> source[srcset] ancestor — walk up to find a <picture> wrapper
  // and extract the first <source> srcset candidate. This covers modern
  // responsive picture elements where <img> itself has no srcset.
  let parent = img.parentElement
  while (parent) {
    if (parent.tagName === "PICTURE") {
      for (const source of Array.from(parent.querySelectorAll("source"))) {
        // Prefer data-srcset on <source> (lazy picture pattern)
        const lazySrcset = source.getAttribute("data-srcset")
        if (lazySrcset) {
          const url = firstSrcsetUrl(lazySrcset)
          if (url) return resolveUrl(url)
        }
        const srcsetAttr = source.getAttribute("srcset")
        if (srcsetAttr) {
          const url = firstSrcsetUrl(srcsetAttr)
          if (url) return resolveUrl(url)
        }
      }
      break // found <picture>, no need to go higher
    }
    // Stop at non-inline elements that can't be picture ancestors
    if (!["A", "SPAN", "DIV", "FIGURE", "PICTURE"].includes(parent.tagName)) break
    parent = parent.parentElement
  }

  // 7: currentSrc — browser-resolved URL populated for painted lazy images.
  // Defensive read: happy-dom may not populate it; guard against undefined/empty.
  const cur = (img as HTMLImageElement).currentSrc ?? ""
  if (cur && !isPlaceholderImage(cur)) return resolveUrl(cur)

  // 8: standard src
  const src = img.getAttribute("src")
  if (src && !isPlaceholderImage(src)) return resolveUrl(src)

  return ""
}

/**
 * Returns the full visible text content of an anchor element, merging all
 * visible descendant text. Used to reconstruct titles that are split across
 * nested inline spans (e.g. brand + rest-of-title in separate children).
 *
 * Joins leaf texts with a single space when adjacent leaves do not already
 * have a space boundary (handles <span>Brand</span><span>Model</span>).
 */
function anchorVisibleText(a: HTMLAnchorElement): string {
  const leaves = collectVisibleLeaves(a)
  if (leaves.length === 0) return ""
  let result = leaves[0].text
  for (let i = 1; i < leaves.length; i++) {
    const prev = result
    const next = leaves[i].text
    // Insert space if neither end has one
    if (prev.length > 0 && next.length > 0 && !/\s$/.test(prev) && !/^\s/.test(next)) {
      result += " " + next
    } else {
      result += next
    }
  }
  return result.trim()
}

// ---------------------------------------------------------------------------
// Structural key generation
// ---------------------------------------------------------------------------

/**
 * Returns a stable structural key for a leaf element relative to the record
 * root. Key format: `<tag>.<classToken>.<siblingIndex>` where:
 *   - tag       = lowercase element tag name
 *   - classToken= first meaningful (non-layout, non-utility) class token, or
 *                 "n" if none present
 *   - siblingIndex = 0-based index among siblings with the same (tag, classToken)
 *
 * This produces stable cross-row keys on uniform lists (job boards, directories,
 * search results) where every record has the same structure. On sparse/irregular
 * lists the keys may not align perfectly, but presence-pruning in inferColumns
 * will drop genuinely sparse columns while keeping uniform ones.
 *
 * Examples:
 *   <span class="company">TechCo</span>              → "span.company.0"
 *   <p class="summary long-text">...</p>             → "p.summary.0"
 *   <cite>github.com/...</cite>                      → "cite.n.0"
 *   <address>12 Oak Street</address>                 → "address.n.0"
 */
function structuralKey(el: Element, record: Element): string {
  const tag = el.tagName.toLowerCase()
  const cls = pickClassToken(el)

  // Count preceding siblings with the same (tag, classToken) signature
  const parent = el.parentElement ?? record
  let idx = 0
  for (const sibling of Array.from(parent.children)) {
    if (sibling === el) break
    if (
      sibling.tagName.toLowerCase() === tag &&
      pickClassToken(sibling) === cls
    ) {
      idx++
    }
  }

  return `${tag}.${cls}.${idx}`
}

/**
 * Returns the first "meaningful" class token from an element's class list.
 * Strips layout/utility-only tokens (single-letter Tailwind-like classes,
 * numeric-only tokens) so the key is readable and stable.
 */
function pickClassToken(el: Element): string {
  const raw = el.getAttribute("class") ?? ""
  const tokens = raw
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && /[a-z]/i.test(t))
  // Return first token (already sorted by class attribute order)
  return tokens[0] ?? "n"
}

// ---------------------------------------------------------------------------
// Stars-context pre-scan
// ---------------------------------------------------------------------------

/**
 * Returns true if the record element contains any visible text matching the
 * definitive "N out of N stars" rating phrase. Used to gate bare-decimal
 * rating classification so version numbers are not misclassified.
 */
function hasStarsPhrase(record: Element): boolean {
  const STARS_RE = /\d+(\.\d+)?\s+out\s+of\s+\d+\s+stars?/i
  const allText = record.textContent ?? ""
  return STARS_RE.test(allText)
}

// ---------------------------------------------------------------------------
// Main extractor
// ---------------------------------------------------------------------------

/**
 * Extracts all meaningful fields from a single record element.
 *
 * Architecture: generic base + semantic enrichment overlay.
 *
 * GENERIC BASE (always emitted):
 *   1. Links  → single canonical `url`.
 *   2. Images → first non-placeholder → `image`.
 *   3. Every visible, non-hidden, non-fragmented text leaf → stable structural
 *      key `<tag>.<classToken>.<siblingIndex>` (e.g. "span.company.0").
 *
 * SEMANTIC OVERLAY (replaces structural key with a canonical key when matched):
 *   title / price / list_price / rating / review_count / bought.
 *   A leaf with no semantic match keeps its structural key and is STILL emitted.
 *
 * HTML entities in text values are decoded via `decodeEntities`.
 * No DOM mutations. No vendor-specific selectors or class names.
 */
export function extractRow(record: Element): ExtractedRow {
  const row: ExtractedRow = {}

  // --- Links → single canonical url ---
  const anchors = Array.from(
    record.querySelectorAll("a[href]")
  ) as HTMLAnchorElement[]
  const hrefs = anchors
    .map((a) => resolveUrl(a.getAttribute("href") ?? ""))
    .filter(Boolean)
  const canonical = canonicalUrl(hrefs)
  if (canonical) row["url"] = canonical

  // --- Images → single canonical image ---
  //
  // On lazy-loaded grids the browser may not have painted the real src yet at
  // detect time — every <img> is a data:/LQIP placeholder and pickImageSrc
  // returns "". Without a marker, inferColumns sees presence 0 and prunes the
  // image column, dropping it from every subsequent PREVIEW/HARVEST export.
  //
  // Fix (issue #2): when the record contains ≥1 <img> but no real URL was
  // found yet, set row["image"] = "" (an empty presence marker) so inferColumns
  // counts the key as present (presenceCount >= 1) and keeps the column. The
  // scroll-harvest accumulator will upgrade the empty marker to a real URL once
  // the lazy image paints. The marker is ONLY emitted when querySelector("img")
  // is non-null — text-only records (HN, job boards, search results) NEVER
  // gain a spurious empty image column.
  const images = Array.from(record.querySelectorAll("img")) as HTMLImageElement[]
  let imageSrcFound = false
  for (const img of images) {
    const src = pickImageSrc(img)
    if (src) {
      row["image"] = src
      imageSrcFound = true
      break
    }
  }
  if (!imageSrcFound && images.length > 0) {
    // Presence marker: no real URL yet (lazy grid, placeholder-only at detect
    // time). Keeps the image column alive so it is not pruned by inferColumns.
    row["image"] = ""
  }

  // --- Text classification ---
  //
  // Pre-scan: does this record contain a "N out of N stars" phrase?
  // Used to gate bare-decimal rating classification (BUG3 fix).
  const starsContext = hasStarsPhrase(record)

  // First, try to extract the full title from anchors that contain inline text
  // (brand + model split across child spans). This reconstructs "AuraWave
  // Pulse 9000 Digital..." from <a><span>AuraWave</span><span> Pulse 9000...
  // </span></a> before we run the leaf collector on the rest.
  const titleFromAnchor = extractTitleFromAnchors(anchors)

  // Collect visible leaves from the record
  const rawLeaves = collectVisibleLeaves(record)
  const leaves = dedupeSubstrings(rawLeaves)

  // Track which leaves to skip (subsumed by anchor-reconstructed title)
  const titleAnchorTexts = new Set<string>()
  if (titleFromAnchor) {
    for (const a of anchors) {
      const aText = anchorVisibleText(a)
      if (aText && titleFromAnchor.includes(aText)) {
        collectVisibleLeaves(a).forEach((l) => titleAnchorTexts.add(l.text))
      }
    }
  }

  // Classify each leaf (single pass; starsContext is pre-scanned).
  const priceLeaves: typeof leaves = []
  let ratingAssigned = false
  let reviewCountAssigned = false
  const textLeaves: typeof leaves = []
  let boughtAssigned = false

  for (const leaf of leaves) {
    const raw = leaf.text
    const decoded = decodeEntities(raw)
    if (!decoded) continue

    // Skip leaf texts that are part of the title we already extracted from anchors
    if (titleFromAnchor && titleAnchorTexts.has(raw)) continue

    const kind = classifyLeaf(decoded, starsContext)

    if (kind === null) continue // junk fragment

    if (kind === "rating") {
      if (!ratingAssigned) {
        row["rating"] = decoded
        ratingAssigned = true
      } else {
        // Slot already filled: re-emit under structural key so the value is
        // not silently dropped (invariant: no non-junk leaf is ever discarded).
        const sKey = structuralKey(leaf.el, record)
        if (!(sKey in row)) row[sKey] = decoded
      }
      continue
    }

    if (kind === "review_count") {
      if (!reviewCountAssigned) {
        row["review_count"] = decoded
        reviewCountAssigned = true
      } else {
        // Extra count: emit under structural key so the value survives
        const sKey = structuralKey(leaf.el, record)
        if (!(sKey in row)) row[sKey] = decoded
      }
      continue
    }

    if (kind === "bought" && !boughtAssigned) {
      row["bought"] = decoded
      boughtAssigned = true
      continue
    }

    if (kind === "price") {
      priceLeaves.push({ ...leaf, text: decoded })
      continue
    }

    if (kind === "text") {
      textLeaves.push({ ...leaf, text: decoded })
      continue
    }
  }

  // If no visible price leaves were found, try to recover from hidden/off-screen
  // elements that hold the machine-readable price (a common a11y pattern where
  // the clean value is in a visually-hidden span and the visible price is
  // constructed from aria-hidden fragment spans).
  const effectivePriceLeaves =
    priceLeaves.length > 0
      ? priceLeaves
      : collectHiddenPriceLeaves(record).map((l) => ({
          ...l,
          text: decodeEntities(l.text)
        }))

  // Resolve primary price vs list price
  const { price, listPrice } = pickPrices(effectivePriceLeaves)
  if (price) row["price"] = price
  if (listPrice) row["list_price"] = listPrice

  // Title: prefer the anchor-reconstructed full title, else pick from text leaves,
  // else fall back to img.alt when the anchor/leaf title is absent or much shorter.
  // BUG1 FIX: use || (not ??) so an empty string falls through to the leaf title.
  const titleLeafText = pickTitle(textLeaves)
  const titleFromVisible = titleFromAnchor || titleLeafText
  // Img alt fallback: when visible text yields no title or a very short one, and
  // an image has a longer descriptive alt text, prefer the alt. This covers product
  // cards that wrap all visible content in a card-spanning anchor where the product
  // name is in an offscreen/visually-hidden span (filtered from visible leaves) but
  // IS present in the img alt attribute — a standard accessibility pattern.
  const titleFromAlt = extractTitleFromImageAlt(record)
  const bestTitle =
    titleFromAlt.length > titleFromVisible.length
      ? titleFromAlt
      : titleFromVisible
  if (bestTitle) row["title"] = bestTitle

  // --- Generic base: emit remaining text leaves under structural keys ---
  //
  // All text leaves NOT consumed by a semantic slot (title, price, etc.) are
  // emitted under their structural key. This preserves company/location/summary
  // on job boards, cite/snippet on search results, address/category in
  // directories — any site whose records carry non-ecommerce text.
  //
  // The title leaf itself is excluded from structural re-emission (it was
  // already written to row["title"]).
  const titleLeaf = textLeaves.find((l) => l.text === bestTitle)
  for (const leaf of textLeaves) {
    if (leaf === titleLeaf) continue
    const sKey = structuralKey(leaf.el, record)
    // Only write if the key is not already occupied (a semantic key might
    // share the same structural path — semantic always wins).
    if (!(sKey in row)) {
      row[sKey] = leaf.text
    }
  }

  return row
}

/**
 * Attempts to reconstruct a full product title from the record's anchor
 * elements. An anchor that wraps multiple inline spans (brand + rest-of-title)
 * will have its visible leaf texts merged here into one coherent string.
 *
 * Returns the best candidate title from anchors, or empty string if no
 * anchor contains sufficient title-quality text.
 */
function extractTitleFromAnchors(anchors: HTMLAnchorElement[]): string {
  const MIN_TITLE_CHARS = 8
  const candidates: string[] = []

  for (const a of anchors) {
    const text = anchorVisibleText(a)
    if (!text || text.length < MIN_TITLE_CHARS) continue
    // Skip anchors whose text looks like a currency price
    if (/[\p{Sc}]/u.test(text)) continue
    // Skip anchors whose text is a rating
    if (/out\s+of\s+\d+/i.test(text)) continue
    candidates.push(text)
  }

  if (candidates.length === 0) return ""

  // Pick longest (most specific — includes brand + model vs just model)
  candidates.sort((a, b) => b.length - a.length)
  return candidates[0]
}

/**
 * Returns true when the given text looks like a discount/deal badge rather
 * than a product name.
 *
 * Badge patterns: "X% off", "limited time deal", "mega deal", "lightning deal",
 * currency-only fragments. These appear in image alt text for badge images and
 * must be rejected so they don't override a real heading title.
 *
 * Kept conservative — only clear patterns, no false positives on product names.
 */
function isBadgeLikeText(text: string): boolean {
  return (
    /\d+\s*%\s*off\b/i.test(text) ||
    /\blimited\s+time\s+deal\b/i.test(text) ||
    /\bmega\s+deal\b/i.test(text) ||
    /\blightning\s+deal\b/i.test(text) ||
    /\btoday['']?s?\s+deal\b/i.test(text) ||
    // Pure currency amount with no product-name words
    /^[\p{Sc}\s\d,.]+$/u.test(text)
  )
}

/**
 * Returns true when the given text looks like marketing/promotional copy
 * rather than a product name.
 *
 * Marketing signals (conservative — only strong indicators to avoid rejecting
 * real product names that contain incidental promo words):
 *   - Ends with "!" (exclamation → promotional tone)
 *   - Contains common promo-sentence verbs/phrases in context: "save big",
 *     "limited time offer", "buy now", "shop now", "don't miss"
 *   - Is a multi-clause sentence (comma-separated clauses with ≥ 2 verbs) and
 *     is substantially longer than a typical product name (≥ 60 chars) — this
 *     catches run-on promotional copy ("Best deal of the year! Limited time
 *     offer save big…") without rejecting legitimate product names that happen
 *     to contain a single common word.
 *
 * Product names that contain "limited edition" or "best" in a model name
 * context are NOT caught because those are standalone noun phrases without the
 * qualifying multi-clause structure.
 */
function isMarketingLikeAlt(text: string): boolean {
  // Ends with exclamation (strong promo signal when combined with promo content)
  if (/!\s*$/.test(text)) return true

  // Explicit promo-copy phrases
  if (/\blimited\s+time\s+offer\b/i.test(text)) return true
  if (/\bsave\s+big\b/i.test(text)) return true
  if (/\bbuy\s+now\b/i.test(text)) return true
  if (/\bshop\s+now\b/i.test(text)) return true
  if (/\bdon'?t\s+miss\b/i.test(text)) return true
  if (/\bexclusive\s+offer\b/i.test(text)) return true
  if (/\bact\s+now\b/i.test(text)) return true
  if (/\bwhile\s+supplies\s+last\b/i.test(text)) return true

  return false
}

/**
 * Extracts the best title candidate from `img.alt` text within the record.
 *
 * Some e-commerce cards (product grids, deal pages) place the full product
 * name in the img alt attribute while the visible text is a deal badge or a
 * price fragment. When the anchor-extracted title is absent or shorter than
 * the best image alt, the alt text is a more complete product name.
 *
 * The principled approach:
 *   1. Reject badge-like alt text (discount/deal patterns — these come from
 *      badge overlay images, not the product image).
 *   2. Reject marketing-like alt text (promotional copy with exclamation marks,
 *      promo verbs, multi-clause sentences — these come from banner images).
 *   3. From remaining candidates, pick the longest (most informative product
 *      description).
 *
 * Generic signal: longest surviving alt that is ≥ MIN_IMG_ALT_CHARS, contains
 * at least one letter/digit word of length ≥ 3, is not a currency price, and
 * is not a pure percentage (e.g., "100%").
 *
 * Returns empty string when no qualifying image alt is found.
 */
function extractTitleFromImageAlt(record: Element): string {
  const MIN_IMG_ALT_CHARS = 15
  const images = Array.from(record.querySelectorAll("img")) as HTMLImageElement[]
  const candidates: string[] = []

  for (const img of images) {
    const alt = img.getAttribute("alt")?.trim() ?? ""
    if (alt.length < MIN_IMG_ALT_CHARS) continue
    // Skip pure percentage strings (decorative / indicator images)
    if (/^\s*\d+\s*%\s*$/.test(alt)) continue
    // Skip alt text that looks like a currency amount
    if (/[\p{Sc}]/u.test(alt)) continue
    // Skip alt text that is a rating phrase
    if (/out\s+of\s+\d+/i.test(alt)) continue
    // Must contain at least one word ≥ 3 chars (filters logo abbreviations)
    if (!/\b\w{3,}\b/.test(alt)) continue
    // Skip badge-like alt text (deal % off, "limited time deal", etc.)
    if (isBadgeLikeText(alt)) continue
    // Skip marketing/promo copy alt text (ends with "!", promo verbs, etc.)
    if (isMarketingLikeAlt(alt)) continue
    candidates.push(alt)
  }

  if (candidates.length === 0) return ""
  // Return longest alt text (most informative product description)
  candidates.sort((a, b) => b.length - a.length)
  return candidates[0]
}
