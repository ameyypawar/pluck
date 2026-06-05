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

/**
 * Picks the best src value from an image element.
 * Prefers `data-src` (lazy-load placeholder override), then `srcset` (first
 * entry), then falls back to `src`. Skips known placeholder patterns like
 * 1×1 transparent GIFs or base64 inlines.
 */
function pickImageSrc(img: HTMLImageElement): string {
  const dataSrc = img.getAttribute("data-src")
  if (dataSrc && !dataSrc.startsWith("data:")) return resolveUrl(dataSrc)

  const srcset = img.getAttribute("srcset")
  if (srcset) {
    // Take the first candidate URL from the srcset list
    const first = srcset.split(",")[0]?.trim().split(/\s+/)[0]
    if (first && !first.startsWith("data:")) return resolveUrl(first)
  }

  const src = img.getAttribute("src")
  if (src && !src.startsWith("data:")) return resolveUrl(src)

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

/**
 * Extracts all meaningful fields from a single record element.
 *
 * Strategy:
 *   1. Links  → resolve all hrefs, dedupe to one canonical `url`.
 *   2. Images → first non-placeholder → `image`.
 *   3. Text   → collect visible leaf nodes (skipping hidden/aria-hidden
 *               duplicates), collapse self-doubled values and substring
 *               redundancies, classify each by generic content pattern into
 *               semantic keys: title / rating / review_count / bought /
 *               price / list_price. Unknown / boilerplate leaves are dropped
 *               to prevent cross-row positional key misalignment.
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
  const images = Array.from(record.querySelectorAll("img")) as HTMLImageElement[]
  for (const img of images) {
    const src = pickImageSrc(img)
    if (src) {
      row["image"] = src
      break
    }
  }

  // --- Text classification ---
  //
  // First, try to extract the full title from anchors that contain inline text
  // (brand + model split across child spans). This reconstructs "AuraWave
  // Pulse 9000 Digital..." from <a><span>AuraWave</span><span> Pulse 9000...
  // </span></a> before we run the leaf collector on the rest.
  const titleFromAnchor = extractTitleFromAnchors(anchors)

  // Collect visible leaves from the record
  const rawLeaves = collectVisibleLeaves(record)
  const leaves = dedupeSubstrings(rawLeaves)

  // Classify each leaf
  const priceLeaves: typeof leaves = []
  let ratingAssigned = false
  let reviewCountAssigned = false
  const textLeaves: typeof leaves = []
  let boughtAssigned = false

  // Track which leaves to skip (subsumed by anchor-reconstructed title)
  const titleAnchorTexts = new Set<string>()
  if (titleFromAnchor) {
    // The leaf texts that together form the anchor title
    for (const a of anchors) {
      const aText = anchorVisibleText(a)
      if (aText && titleFromAnchor.includes(aText)) {
        collectVisibleLeaves(a).forEach((l) => titleAnchorTexts.add(l.text))
      }
    }
  }

  for (const leaf of leaves) {
    const raw = leaf.text
    const decoded = decodeEntities(raw)
    if (!decoded) continue

    // Skip leaf texts that are part of the title we already extracted from anchors
    if (titleFromAnchor && titleAnchorTexts.has(raw)) continue

    const kind = classifyLeaf(decoded)
    if (kind === null) continue // junk fragment

    if (kind === "rating" && !ratingAssigned) {
      row["rating"] = decoded
      ratingAssigned = true
      continue
    }

    // review_count: promote on first-seen, independent of whether a rating was
    // already found (document order may put count before rating in some sites).
    if (kind === "review_count" && !reviewCountAssigned) {
      row["review_count"] = decoded
      reviewCountAssigned = true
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
    }
    // "review_count" leaves that were not promoted (reviewCountAssigned already
    // set) are intentionally discarded — they are numeric fragments, not titles.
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

  // Title: prefer the anchor-reconstructed full title, else pick from text leaves
  const titleLeafText = pickTitle(textLeaves)
  const bestTitle = titleFromAnchor ?? titleLeafText
  if (bestTitle) row["title"] = bestTitle

  // No text_N fallback columns: unclassified leaves (delivery info, deal badges,
  // rank numbers, CTA copy) are transient UI chrome whose document-order position
  // varies by record due to optional elements, causing cross-row key misalignment.
  // Omitting them yields a stable 6-8 column semantic schema.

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
