/**
 * Virtualised-list heuristic for ListPick.
 *
 * Detects when a scroll container is using windowed/virtual rendering, where
 * only a small visible window of records is mounted in the DOM at any time and
 * rows are recycled as the user scrolls.
 *
 * Two signatures are checked:
 *
 *   A) CSS-transform recycler: record elements inside a scrolling container
 *      that use `transform: translateY(…)` or `position: absolute` with an
 *      explicit `top` style. This is the pattern used by react-window,
 *      react-virtualized, TanStack Virtual, etc.
 *
 *   B) Stable-count-with-huge-page: the rendered record count stayed constant
 *      across ≥2 scroll attempts while `document.documentElement.scrollHeight`
 *      is much larger than the viewport height (ratio > VIRTUAL_HEIGHT_RATIO).
 *      This catches CSS-Containment–based virtualizers that don't use absolute
 *      positioning.
 *
 * The function is intentionally pure so it can be unit-tested with JSDOM/
 * happy-dom fixtures.
 */

/** Minimum ratio of scrollHeight to clientHeight to flag Signature B. */
export const VIRTUAL_HEIGHT_RATIO = 10

/**
 * Returns true when ≥50% of `records` use absolute positioning or a CSS
 * transform that includes `translateY`, which is the hallmark of a virtual
 * scroll recycler.
 */
export function hasCssVirtualSignature(records: Element[]): boolean {
  if (records.length === 0) return false

  const threshold = Math.ceil(records.length * 0.5)
  let count = 0

  for (const el of records) {
    const style = window.getComputedStyle(el)
    const isAbsolute = style.position === "absolute"
    const hasTranslateY = /translateY\s*\(/.test(style.transform)
    if (isAbsolute || hasTranslateY) {
      count++
      if (count >= threshold) return true
    }
  }

  return false
}

/** Parameters for Signature-B detection (scroll-stable count + huge page). */
export interface StableCountParams {
  /** Record count observed before the first scroll. */
  countBefore: number
  /** Record count observed after scrolling. */
  countAfter: number
  /** document.documentElement.scrollHeight at time of check. */
  scrollHeight: number
  /** window.innerHeight at time of check. */
  viewportHeight: number
}

/**
 * Returns true when the record count did not grow during a scroll attempt
 * while the page's scroll surface is very large — suggesting the list
 * is being virtualised by holding a fixed DOM window.
 */
export function hasStableCountVirtualSignature(params: StableCountParams): boolean {
  const { countBefore, countAfter, scrollHeight, viewportHeight } = params
  if (viewportHeight <= 0) return false
  const heightRatio = scrollHeight / viewportHeight
  const countUnchanged = countBefore > 0 && countAfter === countBefore
  return countUnchanged && heightRatio > VIRTUAL_HEIGHT_RATIO
}

/**
 * Combines both heuristics: returns true if either CSS or stable-count
 * signature is detected.
 */
export function isVirtualList(
  records: Element[],
  stableParams?: StableCountParams
): boolean {
  if (hasCssVirtualSignature(records)) return true
  if (stableParams && hasStableCountVirtualSignature(stableParams)) return true
  return false
}
