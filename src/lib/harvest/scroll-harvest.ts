/**
 * Generic scroll-based harvest loop for ListPick.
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
 */

import { HARVEST_CONFIG } from "~src/constants/config"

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
