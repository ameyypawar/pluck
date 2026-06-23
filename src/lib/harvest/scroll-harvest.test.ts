// @vitest-environment happy-dom
/**
 * Unit tests for harvestByScroll and harvestAccumulating.
 *
 * Uses happy-dom for browser globals (window, document) so the scroll loop
 * can be exercised without a real browser. window.scrollTo is spied on.
 */

import { beforeEach, describe, expect, it, vi } from "vitest"

import { HarvestAccumulator } from "./accumulator"
import { harvestAccumulating, harvestByScroll, sleep } from "./scroll-harvest"

const scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)

beforeEach(() => {
  scrollToSpy.mockClear()
})

describe("sleep", () => {
  it("resolves after the given delay", async () => {
    const start = Date.now()
    await sleep(50)
    expect(Date.now() - start).toBeGreaterThanOrEqual(40)
  })
})

describe("harvestByScroll", () => {
  it("stops immediately on plateau when count never changes", async () => {
    // countFn always returns 5 — plateau is detected after the first scroll
    const countFn = vi.fn(() => 5)
    const result = await harvestByScroll(countFn, { maxAttempts: 10, waitMs: 0 })

    expect(result.finalCount).toBe(5)
    // One scroll attempt before plateau is detected on the second read
    expect(result.attempts).toBe(1)
    expect(scrollToSpy).toHaveBeenCalledTimes(1)
  })

  it("keeps scrolling while count grows", async () => {
    let callCount = 0
    // Count grows each call: 0, 5, 10, 15, 15, 15 → plateau at 4th attempt
    const countFn = vi.fn(() => {
      const counts = [0, 5, 10, 15, 15, 15]
      return counts[Math.min(callCount++, counts.length - 1)]
    })

    const result = await harvestByScroll(countFn, { maxAttempts: 10, waitMs: 0 })

    expect(result.finalCount).toBe(15)
    // Should have scrolled 4 times (counts 0→5→10→15, then plateau)
    expect(result.attempts).toBe(4)
  })

  it("does not loop when maxAttempts is 0", async () => {
    const countFn = vi.fn(() => 42)
    const result = await harvestByScroll(countFn, { maxAttempts: 0, waitMs: 0 })

    expect(result.attempts).toBe(0)
    expect(scrollToSpy).not.toHaveBeenCalled()
    // finalCount should still be readable
    expect(result.finalCount).toBe(42)
  })

  it("stops at maxAttempts when count keeps growing forever", async () => {
    let n = 0
    const countFn = vi.fn(() => ++n)

    const result = await harvestByScroll(countFn, { maxAttempts: 5, waitMs: 0 })

    expect(result.attempts).toBe(5)
    expect(scrollToSpy).toHaveBeenCalledTimes(5)
  })

  it("handles initial count of 0 without premature plateau exit", async () => {
    // starts at 0, then jumps to 10 — should not plateau on the zero
    let call = 0
    const counts = [0, 0, 10, 10]
    const countFn = vi.fn(() => counts[Math.min(call++, counts.length - 1)])

    const result = await harvestByScroll(countFn, { maxAttempts: 10, waitMs: 0 })

    expect(result.finalCount).toBe(10)
  })

  it("uses HARVEST_CONFIG defaults when opts is omitted", async () => {
    // plateau on first attempt so the loop exits immediately
    const countFn = vi.fn(() => 7)
    const result = await harvestByScroll(countFn)
    // As long as it exits (doesn't hang) and returns a finalCount, defaults work
    expect(result.finalCount).toBe(7)
  })
})

// ---------------------------------------------------------------------------
// harvestAccumulating — scrollContainer path
// ---------------------------------------------------------------------------

describe("harvestAccumulating — scrollContainer path", () => {
  it("scrolls the container element instead of window when scrollContainer provided", async () => {
    // Create a fake container with a spy on scrollTop setter
    let scrollTopValue = 0
    const container = {
      get scrollTop() { return scrollTopValue },
      set scrollTop(v: number) { scrollTopValue = v },
      clientHeight: 500,
      scrollHeight: 2000
    } as unknown as Element

    let callCount = 0
    const records: Element[] = []
    const acc = new HarvestAccumulator()

    const result = await harvestAccumulating(acc, {
      harvestStep: () => {
        callCount++
        return records
      },
      scrollContainer: container,
      getScrollHeight: () => (container as unknown as { scrollHeight: number }).scrollHeight,
      maxAttempts: 3,
      waitMs: 0,
      settleZeroSteps: 3
    })

    // harvestStep was called
    expect(callCount).toBeGreaterThanOrEqual(1)
    // container.scrollTop was advanced (not zero)
    expect(scrollTopValue).toBeGreaterThan(0)
    // window.scrollTo was NOT called (container path used instead)
    expect(scrollToSpy).not.toHaveBeenCalled()
    // result shape is correct
    expect(result.attempts).toBeGreaterThanOrEqual(1)
    expect(result.scrollSamples.length).toBeGreaterThanOrEqual(1)
  })

  it("falls back to window scroll when scrollContainer is absent", async () => {
    scrollToSpy.mockClear()
    const acc = new HarvestAccumulator()
    let callCount = 0
    await harvestAccumulating(acc, {
      harvestStep: () => { callCount++; return [] },
      maxAttempts: 2,
      waitMs: 0,
      settleZeroSteps: 2
    })
    // window.scrollTo should have been called (window path)
    expect(scrollToSpy).toHaveBeenCalled()
  })
})
