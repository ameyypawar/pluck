// @vitest-environment happy-dom
/**
 * Field extraction from a detected record element.
 *
 * Extracts text nodes, anchor hrefs (as absolute URLs), and image src values.
 * No mutations to the DOM.
 */

import type { ExtractedRow } from "./types"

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
 * Extracts all meaningful fields from a single record element.
 *
 * Field discovery strategy (in order of priority):
 *   1. `a[href]` links   → key `link_N`, value = absolute URL
 *   2. `img`             → key `image_N`, value = best src (data-src / srcset / src)
 *   3. Remaining visible text containers (non-empty text not already covered)
 *      → key `text_N`
 *
 * HTML entities in text values are decoded via `decodeEntities`.
 */
export function extractRow(record: Element): ExtractedRow {
  const row: ExtractedRow = {}

  // --- Links ---
  const links = Array.from(record.querySelectorAll("a[href]")) as HTMLAnchorElement[]
  links.forEach((a, i) => {
    const href = resolveUrl(a.getAttribute("href") ?? "")
    if (href) {
      row[`link_${i}`] = href
    }
  })

  // --- Images ---
  const images = Array.from(record.querySelectorAll("img")) as HTMLImageElement[]
  images.forEach((img, i) => {
    const src = pickImageSrc(img)
    if (src) {
      row[`image_${i}`] = src
    }
  })

  // --- Text blocks ---
  // Walk direct and shallow children looking for text-bearing elements.
  // We skip elements that only contain links/images already captured above.
  const textEls = Array.from(
    record.querySelectorAll(
      "h1,h2,h3,h4,h5,h6,p,span,div,li,td,th,dt,dd,label,time,cite,address"
    )
  )

  let textIndex = 0
  for (const el of textEls) {
    // Skip if this element contains only images or links (already captured)
    const onlyMediaChildren =
      el.children.length > 0 &&
      Array.from(el.children).every(
        (c) => c.tagName === "IMG" || c.tagName === "A"
      )
    if (onlyMediaChildren) continue

    const raw = el.textContent?.trim() ?? ""
    if (!raw) continue

    const decoded = decodeEntities(raw)
    if (!decoded) continue

    // Avoid capturing deeply nested duplicates: skip if an ancestor already
    // added the same text via a wider element
    const key = `text_${textIndex}`
    const alreadyCaptured = Object.values(row).includes(decoded)
    if (!alreadyCaptured) {
      row[key] = decoded
      textIndex++
    }
  }

  return row
}
