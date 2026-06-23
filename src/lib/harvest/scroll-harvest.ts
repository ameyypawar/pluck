/**
 * Generic scroll-based harvest loop for Pluck.
 *
 * Generalised from tubio's youtube-dom-scraper.ts playlist/channel scroll loop
 * (lines ~207-228).  The core logic is kept pure enough for unit testing: the
 * caller supplies `countFn` so the DOM and `window.scrollTo` can be replaced
 * with fakes in tests.
 *
 * The loop stops when:
 *   - `countFn()` returns the same value as the previous iteration (plateau), OR
 *   - `maxAttempts` is exhausted.
 *
 * On each iteration it scrolls to `document.documentElement.scrollHeight` and
 * waits `waitMs` before checking the count again — matching tubio's approach.
 *
 * `harvestAccumulating` is an alternative entrypoint that scrolls in fractional
 * innerHeight steps, feeds mounted records to a HarvestAccumulator on each step,
 * and uses settle-termination (N consecutive steps adding zero new fingerprints).
 */

import { HARVEST_CONFIG } from "~src/constants/config"
import type { HarvestAccumulator } from "./accumulator"
import type { ScrollSample } from "~src/lib/detection/virtual-list"

/** Options for `harvestByScroll`. */
export interface HarvestScrollOpts {
  /** Maximum number of scroll attempts before giving up. */
  maxAttempts?: number
  /** Milliseconds to wait between scroll attempts. */
  waitMs?: number
  /**
   * Called after each scroll attempt with the current attempt count and the
   * configured maximum. Use to report progress to the UI without holding a
   * single long-lived sendResponse channel open.
   */
  onProgress?: (done: number, total: number) => void
}

/** Result returned by `harvestByScroll`. */
export interface HarvestScrollResult {
  /** Number of scroll iterations performed. */
  attempts: number
  /** Count returned by `countFn` at the end of the loop. */
  finalCount: number
}

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Scrolls the page incrementally, pausing between scrolls, until the item
 * count reported by `countFn` stops growing (plateau) or `maxAttempts` is
 * reached.
 *
 * @param countFn   Pure function returning the current item count — called
 *                  once per iteration before the scroll, and also before the
 *                  very first scroll to establish the initial baseline.
 * @param opts      Optional overrides for `maxAttempts` and `waitMs`.
 */
export async function harvestByScroll(
  countFn: () => number,
  opts: HarvestScrollOpts = {}
): Promise<HarvestScrollResult> {
  const maxAttempts = opts.maxAttempts ?? HARVEST_CONFIG.MAX_SCROLL_ATTEMPTS
  const waitMs = opts.waitMs ?? HARVEST_CONFIG.SCROLL_WAIT_MS
  const { onProgress } = opts

  let previousCount = -1
  let attempts = 0

  while (attempts < maxAttempts) {
    const currentCount = countFn()

    // Plateau check: same non-zero count as last time means nothing new loaded
    if (currentCount > 0 && currentCount === previousCount) {
      break
    }

    previousCount = currentCount

    // Scroll to trigger lazy-load
    window.scrollTo(0, document.documentElement.scrollHeight)

    await sleep(waitMs)

    attempts++

    // Report progress after each completed scroll attempt
    if (onProgress) {
      onProgress(attempts, maxAttempts)
    }
  }

  return { attempts, finalCount: countFn() }
}

// ---------------------------------------------------------------------------
// Accumulating scroll harvest
// ---------------------------------------------------------------------------

/** Options for `harvestAccumulating`. */
export interface HarvestAccumulatingOpts {
  /**
   * Called once per scroll step with the currently-mounted candidate records.
   * Implementations call `accumulator.accumulate(records)` with the live nodes.
   * Supplied as an injection point so the caller can bind the specific candidate.
   */
  harvestStep: () => Element[]
  /** Maximum number of scroll attempts. Defaults to HARVEST_CONFIG.MAX_SCROLL_ATTEMPTS. */
  maxAttempts?: number
  /** Milliseconds to wait between scroll steps. Defaults to HARVEST_CONFIG.SCROLL_WAIT_MS. */
  waitMs?: number
  /**
   * Number of consecutive steps with zero new fingerprints before terminating.
   * Defaults to HARVEST_CONFIG.SETTLE_ZERO_STEPS.
   */
  settleZeroSteps?: number
  /** Fraction of window.innerHeight to scroll per step. Defaults to HARVEST_CONFIG.STEP_FRACTION. */
  stepFraction?: number
  /**
   * Called after each scroll attempt with (done, total) for progress reporting.
   */
  onProgress?: (done: number, total: number) => void
  /**
   * Optional inner scroll container (e.g. a div with overflow-y:auto/scroll that
   * wraps the record list). When supplied, the loop scrolls this element
   * (`scrollContainer.scrollTop += step`) instead of `window`. The viewport
   * height and scroll height are read from the container's own geometry.
   *
   * When absent (default), the loop scrolls `window` as before — preserving
   * all existing behaviour for non-virtualized window-scroll pages.
   */
  scrollContainer?: Element
  /**
   * Optional override for reading scroll height. When supplied, this function
   * is called instead of `scrollContainer.scrollHeight` (or
   * `document.documentElement.scrollHeight` for window). Useful in tests.
   */
  getScrollHeight?: () => number
}

/** Result returned by `harvestAccumulating`. */
export interface HarvestAccumulatingResult {
  /** Number of scroll steps performed. */
  attempts: number
  /** Final accumulated record count (accumulator.size). */
  finalSize: number
  /** Scroll samples collected (one per step) for virtualization classification. */
  scrollSamples: ScrollSample[]
}

/**
 * Accumulating scroll harvest loop.
 *
 * Each step:
 *   1. Calls `opts.harvestStep()` to get the mounted candidate records.
 *   2. Feeds them to `accumulator.accumulate()`.
 *   3. Scrolls by `stepFraction * window.innerHeight`.
 *   4. Waits `waitMs`.
 *   5. Records a {childCount, scrollHeight} sample.
 *
 * Terminates after `settleZeroSteps` consecutive steps that add zero new
 * fingerprints, OR after `maxAttempts` steps.
 *
 * Does NOT call `window.scrollTo` when it is unavailable (safe in tests that
 * inject a fake harvestStep without a real browser environment).
 */
export async function harvestAccumulating(
  accumulator: HarvestAccumulator,
  opts: HarvestAccumulatingOpts
): Promise<HarvestAccumulatingResult> {
  const maxAttempts = opts.maxAttempts ?? HARVEST_CONFIG.MAX_SCROLL_ATTEMPTS
  const waitMs = opts.waitMs ?? HARVEST_CONFIG.SCROLL_WAIT_MS
  const settleZeroSteps = opts.settleZeroSteps ?? HARVEST_CONFIG.SETTLE_ZERO_STEPS
  const stepFraction = opts.stepFraction ?? HARVEST_CONFIG.STEP_FRACTION
  const { onProgress, scrollContainer, getScrollHeight } = opts

  const scrollSamples: ScrollSample[] = []
  let consecutiveZeroSteps = 0
  let attempts = 0

  while (attempts < maxAttempts) {
    const prevSize = accumulator.size

    // Harvest currently-mounted records
    const records = opts.harvestStep()
    accumulator.accumulate(records)

    // Record scroll sample — use container scrollHeight when available
    const childCount = records.length
    let scrollHeight = 0
    if (getScrollHeight) {
      scrollHeight = getScrollHeight()
    } else if (scrollContainer) {
      scrollHeight = scrollContainer.scrollHeight
    } else if (typeof document !== "undefined") {
      scrollHeight = document.documentElement.scrollHeight
    }
    scrollSamples.push({ childCount, scrollHeight })

    // Settle check: how many new fingerprints this step?
    const newCount = accumulator.countNewSince(prevSize)
    if (newCount === 0) {
      consecutiveZeroSteps++
      if (consecutiveZeroSteps >= settleZeroSteps) {
        attempts++
        break
      }
    } else {
      consecutiveZeroSteps = 0
    }

    // Scroll: use inner container when provided, else window
    if (scrollContainer) {
      // Container-scroll path: advance scrollTop by stepFraction * clientHeight
      const clientH = scrollContainer.clientHeight || 800
      scrollContainer.scrollTop += Math.round(clientH * stepFraction)
    } else if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      // Window-scroll path (unchanged behaviour)
      const step =
        (typeof window.innerHeight === "number" ? window.innerHeight : 800) *
        stepFraction
      const current =
        typeof window.pageYOffset === "number"
          ? window.pageYOffset
          : (typeof window.scrollY === "number" ? window.scrollY : 0)
      window.scrollTo(0, current + step)
    }

    await sleep(waitMs)
    attempts++

    if (onProgress) {
      onProgress(attempts, maxAttempts)
    }
  }

  return { attempts, finalSize: accumulator.size, scrollSamples }
}
