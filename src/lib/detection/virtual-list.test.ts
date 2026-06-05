// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"

import {
  classifyVirtualization,
  hasCssVirtualSignature,
  hasStableCountVirtualSignature,
  isVirtualList,
  VIRTUAL_HEIGHT_RATIO
} from "./virtual-list"

// ---------------------------------------------------------------------------
// hasCssVirtualSignature
// ---------------------------------------------------------------------------

describe("hasCssVirtualSignature", () => {
  it("returns false for an empty array", () => {
    expect(hasCssVirtualSignature([])).toBe(false)
  })

  it("returns false when records use static positioning", () => {
    const doc = new DOMParser().parseFromString(
      `<ul>
        <li style="position:relative">Item 1</li>
        <li style="position:relative">Item 2</li>
        <li style="position:relative">Item 3</li>
        <li style="position:relative">Item 4</li>
      </ul>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("li"))
    // happy-dom returns empty string for unset transform; no absolute positioning
    expect(hasCssVirtualSignature(records)).toBe(false)
  })

  it("returns true when ≥50% of records use position:absolute", () => {
    const doc = new DOMParser().parseFromString(
      `<div style="position:relative;height:400px">
        <div style="position:absolute;top:0px">Row 1</div>
        <div style="position:absolute;top:40px">Row 2</div>
        <div style="position:absolute;top:80px">Row 3</div>
        <div style="position:static">Row 4 (non-virtual)</div>
      </div>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("div > div"))
    // 3 of 4 records are absolute → exceeds 50% threshold
    expect(hasCssVirtualSignature(records)).toBe(true)
  })

  it("returns false when fewer than 50% use absolute positioning", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <div style="position:absolute;top:0px">Row 1</div>
        <div style="position:static">Row 2</div>
        <div style="position:static">Row 3</div>
        <div style="position:static">Row 4</div>
      </div>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("div > div"))
    // 1 of 4 is absolute = 25% — below threshold
    expect(hasCssVirtualSignature(records)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// hasStableCountVirtualSignature
// ---------------------------------------------------------------------------

describe("hasStableCountVirtualSignature", () => {
  const hugeScroll = {
    scrollHeight: 100_000,
    viewportHeight: 800
  }

  it("returns false when countBefore is 0", () => {
    expect(
      hasStableCountVirtualSignature({
        countBefore: 0,
        countAfter: 0,
        ...hugeScroll
      })
    ).toBe(false)
  })

  it("returns false when count grew after scroll", () => {
    expect(
      hasStableCountVirtualSignature({
        countBefore: 20,
        countAfter: 40,
        ...hugeScroll
      })
    ).toBe(false)
  })

  it("returns false when count is stable but page is not especially tall", () => {
    expect(
      hasStableCountVirtualSignature({
        countBefore: 20,
        countAfter: 20,
        scrollHeight: 2000,
        viewportHeight: 800
        // ratio = 2.5, below VIRTUAL_HEIGHT_RATIO
      })
    ).toBe(false)
  })

  it("returns true when count is stable and page is very tall", () => {
    // ratio = 100_000 / 800 = 125, well above threshold
    expect(
      hasStableCountVirtualSignature({
        countBefore: 20,
        countAfter: 20,
        ...hugeScroll
      })
    ).toBe(true)
  })

  it("returns false when viewportHeight is 0 (avoids division by zero)", () => {
    expect(
      hasStableCountVirtualSignature({
        countBefore: 20,
        countAfter: 20,
        scrollHeight: 100_000,
        viewportHeight: 0
      })
    ).toBe(false)
  })

  it(`uses VIRTUAL_HEIGHT_RATIO = ${VIRTUAL_HEIGHT_RATIO} as the threshold`, () => {
    const viewportHeight = 800
    const atBoundary = (VIRTUAL_HEIGHT_RATIO + 0.1) * viewportHeight
    const belowBoundary = VIRTUAL_HEIGHT_RATIO * viewportHeight

    expect(
      hasStableCountVirtualSignature({
        countBefore: 10,
        countAfter: 10,
        scrollHeight: atBoundary,
        viewportHeight
      })
    ).toBe(true)

    expect(
      hasStableCountVirtualSignature({
        countBefore: 10,
        countAfter: 10,
        scrollHeight: belowBoundary,
        viewportHeight
      })
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// isVirtualList (combined)
// ---------------------------------------------------------------------------

describe("isVirtualList", () => {
  it("returns false when neither signature fires", () => {
    const doc = new DOMParser().parseFromString(
      `<ul><li>A</li><li>B</li><li>C</li></ul>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("li"))
    expect(
      isVirtualList(records, {
        countBefore: 3,
        countAfter: 5,
        scrollHeight: 2000,
        viewportHeight: 800
      })
    ).toBe(false)
  })

  it("returns true when stable-count signature fires (without CSS signature)", () => {
    const doc = new DOMParser().parseFromString(
      `<ul><li>A</li><li>B</li><li>C</li></ul>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("li"))
    expect(
      isVirtualList(records, {
        countBefore: 3,
        countAfter: 3,
        scrollHeight: 100_000,
        viewportHeight: 800
      })
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// FIX 2 pin-test: hasCssVirtualSignature — getComputedStyle unavailable
// ---------------------------------------------------------------------------

describe("hasCssVirtualSignature — FIX 2: getComputedStyle guard", () => {
  it("returns false (not throws) when getComputedStyle is undefined", () => {
    // Temporarily remove getComputedStyle from window
    const orig = window.getComputedStyle
    // @ts-expect-error intentionally sabotage for test
    delete window.getComputedStyle

    const doc = new DOMParser().parseFromString(
      `<ul><li>A</li><li>B</li></ul>`,
      "text/html"
    )
    const records = Array.from(doc.querySelectorAll("li"))

    let result: boolean | undefined
    expect(() => {
      result = hasCssVirtualSignature(records)
    }).not.toThrow()
    expect(result).toBe(false)

    // Restore
    window.getComputedStyle = orig
  })

  it("returns false (not throws) when getComputedStyle throws for a detached node", () => {
    const orig = window.getComputedStyle
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => {
      throw new Error("The node is not attached to a document")
    })

    const el = document.createElement("div")
    el.textContent = "detached"

    let result: boolean | undefined
    expect(() => {
      result = hasCssVirtualSignature([el])
    }).not.toThrow()
    expect(result).toBe(false)

    vi.restoreAllMocks()
    window.getComputedStyle = orig
  })
})

// ---------------------------------------------------------------------------
// FIX 3 + FIX 4 pin-tests: classifyVirtualization
// ---------------------------------------------------------------------------

describe("classifyVirtualization — FIX 4: full coverage", () => {
  it("returns 'static' for fewer than 2 samples", () => {
    expect(classifyVirtualization([])).toBe("static")
    expect(classifyVirtualization([{ childCount: 10, scrollHeight: 5000 }])).toBe("static")
  })

  it("classifies 'replacing' — childCount constant, scrollHeight grows", () => {
    // react-window pattern: fixed 20-row window, page grows
    const samples = [
      { childCount: 20, scrollHeight: 5_000 },
      { childCount: 20, scrollHeight: 10_000 },
      { childCount: 20, scrollHeight: 15_000 },
      { childCount: 21, scrollHeight: 20_000 }, // tiny dev (5%) within STABLE_CHILD_VARIANCE_FRAC=15%
      { childCount: 20, scrollHeight: 25_000 }
    ]
    expect(classifyVirtualization(samples)).toBe("replacing")
  })

  it("classifies 'appending' — childCount grows, scrollHeight grows", () => {
    const samples = [
      { childCount: 10, scrollHeight: 2_000 },
      { childCount: 20, scrollHeight: 4_000 },
      { childCount: 30, scrollHeight: 6_000 },
      { childCount: 40, scrollHeight: 8_000 }
    ]
    expect(classifyVirtualization(samples)).toBe("appending")
  })

  it("classifies 'static' — neither childCount nor scrollHeight changes", () => {
    const samples = [
      { childCount: 15, scrollHeight: 3_000 },
      { childCount: 15, scrollHeight: 3_010 }, // growth < MIN_SCROLL_GROWTH(100)
      { childCount: 15, scrollHeight: 3_020 }
    ]
    expect(classifyVirtualization(samples)).toBe("static")
  })

  it("FIX 3: single zero-count blip does NOT flip a 'replacing' list to 'static'", () => {
    // One frame with childCount=0 (timing race / empty harvest step)
    const samples = [
      { childCount: 20, scrollHeight: 5_000 },
      { childCount: 20, scrollHeight: 10_000 },
      { childCount: 0,  scrollHeight: 12_000 }, // blip
      { childCount: 20, scrollHeight: 15_000 },
      { childCount: 20, scrollHeight: 20_000 }
    ]
    expect(classifyVirtualization(samples)).toBe("replacing")
  })

  it("FIX 3: single zero-count blip does NOT flip an 'appending' list to wrong state", () => {
    const samples = [
      { childCount: 10, scrollHeight: 2_000 },
      { childCount: 0,  scrollHeight: 3_000 }, // blip
      { childCount: 20, scrollHeight: 4_000 },
      { childCount: 30, scrollHeight: 6_000 }
    ]
    expect(classifyVirtualization(samples)).toBe("appending")
  })

  it("falls back to original samples when all are zero-count (returns static)", () => {
    const samples = [
      { childCount: 0, scrollHeight: 5_000 },
      { childCount: 0, scrollHeight: 10_000 }
    ]
    // All zero → nonZero.length < 2 → use original → mean=0 → childStable false; childGrew false → static
    expect(classifyVirtualization(samples)).toBe("static")
  })
})
