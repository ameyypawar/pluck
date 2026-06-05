// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"

import { detectRecords } from "../detection/detect-records"
import { buildTable, inferColumns } from "./infer-columns"

describe("inferColumns", () => {
  it("includes columns present in >= 50% of rows", () => {
    const rows = [
      { name: "Alice", role: "Engineer" },
      { name: "Bob", role: "Designer" },
      { name: "Carol" } // role missing
    ]
    const cols = inferColumns(rows)
    const keys = cols.map((c) => c.key)
    // name: 3/3 = 100% → included; role: 2/3 = 67% → included
    expect(keys).toContain("name")
    expect(keys).toContain("role")
  })

  it("excludes columns present in < 50% of rows", () => {
    const rows = [
      { name: "Alice", bonus: "yes" },
      { name: "Bob" },
      { name: "Carol" }
    ]
    const cols = inferColumns(rows)
    const keys = cols.map((c) => c.key)
    // bonus: 1/3 = 33% → excluded
    expect(keys).not.toContain("bonus")
    expect(keys).toContain("name")
  })

  it("orders by presence count descending then first-seen ascending", () => {
    const rows = [
      { a: "1", b: "x" },
      { a: "2", b: "y" },
      { a: "3" }
    ]
    const cols = inferColumns(rows)
    // a: 3/3; b: 2/3 → a comes first
    expect(cols[0].key).toBe("a")
    expect(cols[1].key).toBe("b")
  })

  it("returns empty array for empty rows input", () => {
    expect(inferColumns([])).toHaveLength(0)
  })
})

describe("buildTable — product-grid fixture", () => {
  it("produces the expected record count", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(table.rows.length).toBe(5)
  })

  it("includes at least a link column and a text column", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    const hasLink = keys.some((k) => k.startsWith("link_"))
    const hasText = keys.some((k) => k.startsWith("text_"))
    expect(hasLink).toBe(true)
    expect(hasText).toBe(true)
  })
})

describe("buildTable — job-board fixture", () => {
  it("produces the expected record count", () => {
    const doc = loadFixture("job-board")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(table.rows.length).toBe(5)
  })

  it("contains link and text columns", () => {
    const doc = loadFixture("job-board")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys.some((k) => k.startsWith("link_"))).toBe(true)
    expect(keys.some((k) => k.startsWith("text_"))).toBe(true)
  })
})

describe("buildTable — search-results fixture", () => {
  it("produces the expected record count", () => {
    const doc = loadFixture("search-results")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(table.rows.length).toBe(4)
  })
})

describe("buildTable — directory fixture", () => {
  it("produces the expected record count", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(table.rows.length).toBe(5)
  })

  it("includes link, text columns for directory entries", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys.some((k) => k.startsWith("link_"))).toBe(true)
    expect(keys.some((k) => k.startsWith("text_"))).toBe(true)
  })
})
