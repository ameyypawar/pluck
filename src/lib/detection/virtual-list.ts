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
 *
 * Guards against partial environments (happy-dom, detached nodes, SSR) where
 * window.getComputedStyle may be unavailable or return null.
 */
export function hasCssVirtualSignature(records: Element[]): boolean {
  if (records.length === 0) return false

  // Feature-detect getComputedStyle; return safe default if unavailable.
  if (
    typeof window === "undefined" ||
    typeof window.getComputedStyle !== "function"
  ) {
    return false
  }

  const threshold = Math.ceil(records.length * 0.5)
  let count = 0

  for (const el of records) {
    try {
      const style = window.getComputedStyle(el)
      if (!style) continue
      const isAbsolute = style.position === "absolute"
      const hasTranslateY = /translateY\s*\(/.test(style.transform ?? "")
      if (isAbsolute || hasTranslateY) {
        count++
        if (count >= threshold) return true
      }
    } catch {
      // Detached node or restricted environment — skip this element.
      continue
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

// ---------------------------------------------------------------------------
// Three-state virtualization classifier
// ---------------------------------------------------------------------------

/** A single scroll-step sample for virtualization classification. */
export interface ScrollSample {
  /** Number of children of the candidate container at this step. */
  childCount: number
  /** document.documentElement.scrollHeight at this step. */
  scrollHeight: number
}

/**
 * Classifies the virtualization state of a scroll container from a series
 * of {childCount, scrollHeight} samples collected during a scroll harvest.
 *
 *   "replacing"  — childCount stays roughly constant (variance ≤ STABLE_CHILD_VARIANCE)
 *                  while scrollHeight grows significantly. Classic virtual/windowed
 *                  renderer: rows are recycled, not appended.
 *
 *   "appending"  — both childCount and scrollHeight grow. Lazy-load appending.
 *
 *   "static"     — neither childCount nor scrollHeight changes meaningfully.
 *
 * Pure function; no DOM access; unit-testable without layout.
 */
export type VirtualizationState = import("./types").VirtualizationState

/** Max child-count variance (as fraction of mean) to classify as "stable count". */
const STABLE_CHILD_VARIANCE_FRAC = 0.15

/** Min scrollHeight growth (px) required to call it "growing". */
const MIN_SCROLL_GROWTH = 100

export function classifyVirtualization(samples: ScrollSample[]): VirtualizationState {
  if (samples.length < 2) return "static"

  // Filter out zero-count blip samples before classification so that a single
  // empty harvest step (e.g. timing race during scroll) does not flip a real
  // windowed list to 'static'. Retain at least 2 samples; if all are zero,
  // fall through to 'static'.
  const nonZero = samples.filter((s) => s.childCount > 0)
  const effective = nonZero.length >= 2 ? nonZero : samples

  const firstChild = effective[0].childCount
  const lastChild = effective[effective.length - 1].childCount
  const firstHeight = effective[0].scrollHeight
  const lastHeight = effective[effective.length - 1].scrollHeight

  const heightGrew = lastHeight - firstHeight > MIN_SCROLL_GROWTH

  // Check child-count stability across non-blip samples
  const childCounts = effective.map((s) => s.childCount)
  const mean = childCounts.reduce((a, b) => a + b, 0) / childCounts.length
  const maxDev = Math.max(...childCounts.map((c) => Math.abs(c - mean)))
  const childStable = mean > 0 && maxDev / mean <= STABLE_CHILD_VARIANCE_FRAC

  if (childStable && heightGrew) {
    return "replacing"
  }

  const childGrew = lastChild > firstChild
  if (childGrew && heightGrew) {
    return "appending"
  }

  return "static"
}
