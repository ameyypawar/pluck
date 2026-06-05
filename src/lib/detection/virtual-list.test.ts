// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import {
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
