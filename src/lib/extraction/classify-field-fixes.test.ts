// @vitest-environment happy-dom
/**
 * Focused pin-tests for the three surgical fixes in classify-field.ts.
 *
 * FIX1 — numeric-leaf survival: "4.2", "50%", "47", etc. must NOT be dropped.
 * FIX2 — review_count is rating-grounded: grouped numbers without stars context
 *         must NOT be promoted to review_count.
 * FIX3 — chrome filters tightened: "Free shipping included on all orders" must
 *         survive while Amazon-style "FREE delivery <day>" still gets pruned.
 */

import { describe, expect, it } from "vitest"

import { classifyLeaf } from "./classify-field"
import { extractRow } from "./extract-fields"
import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
import { detectRecords } from "../detection/detect-records"
import { buildTable } from "./infer-columns"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRecord(html: string): Element {
  const doc = new DOMParser().parseFromString(html, "text/html")
  return doc.body.firstElementChild!
}

// ---------------------------------------------------------------------------
// FIX1 — numeric-leaf survival
// ---------------------------------------------------------------------------

describe("FIX1: numeric leaves must not be silently dropped", () => {
  it('classifyLeaf("4.2") returns "text" (not null)', () => {
    expect(classifyLeaf("4.2")).toBe("text")
  })

  it('classifyLeaf("1.5") returns "text"', () => {
    expect(classifyLeaf("1.5")).toBe("text")
  })

  it('classifyLeaf("12.5") returns "text"', () => {
    expect(classifyLeaf("12.5")).toBe("text")
  })

  it('classifyLeaf("3.14") returns "text"', () => {
    expect(classifyLeaf("3.14")).toBe("text")
  })

  it('classifyLeaf("99") returns "text" (2-digit number)', () => {
    expect(classifyLeaf("99")).toBe("text")
  })

  it('classifyLeaf("47") returns "text" (2-digit count fragment)', () => {
    expect(classifyLeaf("47")).toBe("text")
  })

  it('classifyLeaf("50%") returns "text" (percentage)', () => {
    expect(classifyLeaf("50%")).toBe("text")
  })

  it('classifyLeaf("25%") returns "text"', () => {
    expect(classifyLeaf("25%")).toBe("text")
  })

  // These must still be null (pure junk / fragments already handled)
  it('classifyLeaf("#") returns null (pure punct)', () => {
    expect(classifyLeaf("#")).toBeNull()
  })

  it('classifyLeaf("•") returns null', () => {
    expect(classifyLeaf("•")).toBeNull()
  })

  it('classifyLeaf("|") returns null', () => {
    expect(classifyLeaf("|")).toBeNull()
  })

  it('classifyLeaf("") returns null (empty)', () => {
    expect(classifyLeaf("")).toBeNull()
  })

  it("extractRow on <h3> + <span>4.2</span> yields both title AND '4.2' cell", () => {
    const record = makeRecord(
      '<div><h3>Some Package</h3><span class="ver">4.2</span></div>'
    )
    const row = extractRow(record)
    const values = Object.values(row)
    // Title must be captured
    expect(
      values.some((v) => v.includes("Some Package")),
      "title must be captured"
    ).toBe(true)
    // "4.2" must survive in some cell
    expect(
      values.some((v) => v === "4.2"),
      '"4.2" must survive in some cell'
    ).toBe(true)
  })

  it('extractRow captures "50%" in some cell', () => {
    const record = makeRecord(
      '<div><h3>Deal of the Day</h3><span class="disc">50%</span></div>'
    )
    const row = extractRow(record)
    expect(
      Object.values(row).some((v) => v === "50%"),
      '"50%" must survive in some cell'
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// FIX2 — review_count is rating-grounded
// ---------------------------------------------------------------------------

describe("FIX2: grouped number without stars context must NOT be review_count", () => {
  it('classifyLeaf("1,240,000", false) is NOT review_count', () => {
    expect(classifyLeaf("1,240,000", false)).not.toBe("review_count")
  })

  it('classifyLeaf("12,400", false) is NOT review_count', () => {
    expect(classifyLeaf("12,400", false)).not.toBe("review_count")
  })

  it('classifyLeaf("5,000", false) is NOT review_count (no stars context)', () => {
    expect(classifyLeaf("5,000", false)).not.toBe("review_count")
  })

  it('classifyLeaf("5,000", false) returns "text" so value is preserved', () => {
    expect(classifyLeaf("5,000", false)).toBe("text")
  })

  it('classifyLeaf("1,634", true) IS review_count (stars context present)', () => {
    expect(classifyLeaf("1,634", true)).toBe("review_count")
  })

  it('classifyLeaf("57,092", true) IS review_count (stars context present)', () => {
    expect(classifyLeaf("57,092", true)).toBe("review_count")
  })

  it("extractRow: grouped number without nearby stars stays as structural key cell, not review_count", () => {
    const record = makeRecord(
      '<li><h2><a href="/d/1">Tech Corp</a></h2>' +
        "<span>Employees: 12,400</span>" +
        "<span>Founded 2010</span></li>"
    )
    const row = extractRow(record)
    // review_count must NOT be set
    expect(
      row["review_count"],
      "review_count must not be set when no stars context"
    ).toBeUndefined()
    // The number must still survive somewhere
    expect(
      Object.values(row).some((v) => v.includes("12,400")),
      '"12,400" must survive in some cell'
    ).toBe(true)
  })

  it("amazon-carousel review_count still populated despite FIX2 (stars context present)", () => {
    const doc = loadFixture("amazon-carousel")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const rcCol = table.columns.find((c) => c.key === "review_count")
    expect(rcCol, "review_count column must still exist for amazon-carousel").toBeDefined()
    for (const row of table.rows) {
      const v = row["review_count"] ?? ""
      expect(v, "review_count must be populated in every amazon row").toBeTruthy()
      expect(/^(19|20)\d{2}$/.test(v), "must not be a year").toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// FIX3 — chrome filters tightened
// ---------------------------------------------------------------------------

describe("FIX3: tightened chrome filters", () => {
  // Strings that MUST now survive (not be null)
  it('classifyLeaf("Free shipping included on all orders") returns "text"', () => {
    expect(classifyLeaf("Free shipping included on all orders")).toBe("text")
  })

  it('classifyLeaf("3 sizes options") returns "text" (not null)', () => {
    expect(classifyLeaf("3 sizes options")).toBe("text")
  })

  it('classifyLeaf("Free returns on all items") returns "text"', () => {
    expect(classifyLeaf("Free returns on all items")).toBe("text")
  })

  it('classifyLeaf("Ships within 2-3 business days") returns "text"', () => {
    expect(classifyLeaf("Ships within 2-3 business days")).toBe("text")
  })

  // Amazon-style chrome that MUST still be null
  it('classifyLeaf("FREE delivery Thu, 5 Jun") returns null (Amazon ETA chrome)', () => {
    expect(classifyLeaf("FREE delivery Thu, 5 Jun")).toBeNull()
  })

  it('classifyLeaf("FREE shipping Mon, 10 Jun") returns null (Amazon ETA chrome)', () => {
    expect(classifyLeaf("FREE shipping Mon, 10 Jun")).toBeNull()
  })

  it('classifyLeaf("3 options") returns null (exact CTA count+options)', () => {
    expect(classifyLeaf("3 options")).toBeNull()
  })

  it('classifyLeaf("12 option") returns null (exact CTA count+option)', () => {
    expect(classifyLeaf("12 option")).toBeNull()
  })

  it('classifyLeaf("Mon, 9 Jun") returns null (short weekday+date chrome)', () => {
    expect(classifyLeaf("Mon, 9 Jun")).toBeNull()
  })

  // Probe: extractRow on a record with legit shipping copy preserves it
  it('extractRow preserves "Free shipping included on all orders" in some cell', () => {
    const record = makeRecord(
      '<div class="product-card">' +
        '<h3><a href="https://store.example.com/p/1">Nice Gadget</a></h3>' +
        '<span class="price">$49.99</span>' +
        '<span class="ship-note">Free shipping included on all orders</span>' +
        "</div>"
    )
    const row = extractRow(record)
    expect(
      Object.values(row).some((v) => v.includes("Free shipping included")),
      '"Free shipping included on all orders" must be preserved in some cell'
    ).toBe(true)
  })

  // amazon-carousel must still prune delivery/CTA chrome (column count check)
  it("amazon-carousel column count stays <= 10 after FIX3", () => {
    const doc = loadFixture("amazon-carousel")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(
      table.columns.length,
      `amazon-carousel must have <= 10 columns, got: ${table.columns.map((c) => c.key).join(", ")}`
    ).toBeLessThanOrEqual(10)
  })
})

// ---------------------------------------------------------------------------
// FIX4 — second rating leaf must not be silently dropped
// ---------------------------------------------------------------------------

describe("FIX4: second rating-classified leaf re-emits under structural key", () => {
  it("record with '4.5 out of 5 stars' AND standalone '4.2' — rating='4.5...' AND '4.2' survives in some cell", () => {
    // starsContext is set because "4.5 out of 5 stars" is present in textContent.
    // classifyLeaf("4.2", true) => "rating" (BARE_RATING_RE + starsContext).
    // The second rating must not be dropped; it must appear under a structural key.
    const record = makeRecord(
      '<div>' +
        '<h3><a href="/p/1">Widget Pro 3000</a></h3>' +
        '<span class="stars">4.5 out of 5 stars</span>' +
        '<span class="score">4.2</span>' +
        '</div>'
    )
    const row = extractRow(record)
    const values = Object.values(row)

    // Primary rating slot must hold the "N out of N stars" form
    expect(row["rating"], "rating must be the full stars phrase").toMatch(
      /4\.5 out of 5 stars/i
    )

    // The bare decimal "4.2" must appear somewhere in the row (structural key)
    expect(
      values.some((v) => v === "4.2"),
      '"4.2" must survive under a structural key, not be silently dropped'
    ).toBe(true)
  })

  it("amazon-carousel column count stays <= 10 after FIX4 (hidden-span dedup still works)", () => {
    const doc = loadFixture("amazon-carousel")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(
      table.columns.length,
      `amazon-carousel must have <= 10 columns after FIX4, got: ${table.columns.map((c) => c.key).join(", ")}`
    ).toBeLessThanOrEqual(10)
  })
})
