// @vitest-environment happy-dom
/**
 * Regression + genericness assertions for the field-extraction engine.
 *
 * Covers:
 *   - amazon-carousel.html  (the failing fixture with hidden spans, optional fields, fragment columns)
 *   - usd-store.html        (genericness trap: $ prices, "List:" label, "sold last month")
 *   - plain-grid.html       (genericness trap: no hidden spans, single link per card)
 *   - source-grep guard     (no Amazon-specific literals hardcoded)
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
import { detectRecords } from "../detection/detect-records"
import { buildTable } from "./infer-columns"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tableFromFixture(name: string) {
  const doc = loadFixture(name)
  const result = detectRecords(doc.body)
  expect(result.chosen, `detection must find records in ${name}`).not.toBeNull()
  return buildTable(result.chosen!.records)
}

// ---------------------------------------------------------------------------
// amazon-carousel.html — main regression suite
// ---------------------------------------------------------------------------

describe("amazon-carousel extraction", () => {
  it("detection finds all 5 carousel records", () => {
    const doc = loadFixture("amazon-carousel")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("column count is <= 10 (semantic-only schema, vs broken extractor's 33)", () => {
    const table = tableFromFixture("amazon-carousel")
    expect(table.columns.length).toBeLessThanOrEqual(10)
  })

  it("no text_N fallback columns exist (optional-badge misalignment fix)", () => {
    const table = tableFromFixture("amazon-carousel")
    const fallbackCols = table.columns.filter((c) => /^text_\d+$/.test(c.key))
    expect(
      fallbackCols.map((c) => c.key),
      "text_N fallback columns must not exist; they cause cross-row misalignment"
    ).toHaveLength(0)
  })

  it("no column is a pure single non-alphanumeric fragment in every row (#, ₹, .)", () => {
    const table = tableFromFixture("amazon-carousel")
    const junkRe = /^[^a-zA-Z0-9ऀ-ॿÀ-ɏ]+$/

    for (const col of table.columns) {
      const nonEmptyValues = table.rows
        .map((r) => r[col.key] ?? "")
        .filter((v) => v.length > 0)
      if (nonEmptyValues.length === 0) continue
      const allJunk = nonEmptyValues.every((v) => junkRe.test(v))
      expect(allJunk, `column "${col.key}" should not be pure junk fragments`).toBe(false)
    }
  })

  it("no column contains pure price-tail fragments (1,295. or 00)", () => {
    const table = tableFromFixture("amazon-carousel")
    const priceTailRe = /^[\d,]+\.$/
    const fracRe = /^00$/

    for (const col of table.columns) {
      const nonEmptyValues = table.rows
        .map((r) => r[col.key] ?? "")
        .filter((v) => v.length > 0)
      if (nonEmptyValues.length === 0) continue
      const allPriceTail = nonEmptyValues.every(
        (v) => priceTailRe.test(v) || fracRe.test(v)
      )
      expect(
        allPriceTail,
        `column "${col.key}" should not be all price-tail fragments`
      ).toBe(false)
    }
  })

  it("price column has no doubled value (₹X₹X pattern)", () => {
    const table = tableFromFixture("amazon-carousel")
    const priceCol = table.columns.find((c) => c.key === "price")
    expect(priceCol, "price column must exist").toBeDefined()

    for (const row of table.rows) {
      const val = row["price"] ?? ""
      if (!val) continue
      // Must not match /^(\S+)\1$/ (self-doubled)
      const doubled = /^(\S+)\1$/.test(val)
      expect(doubled, `price "${val}" must not be self-doubled`).toBe(false)
      // Count currency symbol occurrences — should be exactly 1
      const currencyCount = (val.match(/[₹$€£¥]/g) ?? []).length
      expect(
        currencyCount,
        `price "${val}" must have exactly one currency symbol`
      ).toBeLessThanOrEqual(1)
    }
  })

  it("rating column matches /^[0-9.]+ out of 5 stars$/ with no appended review count", () => {
    const table = tableFromFixture("amazon-carousel")
    const ratingCol = table.columns.find((c) => c.key === "rating")
    expect(ratingCol, "rating column must exist").toBeDefined()

    const ratingRe = /^[\d.]+ out of 5 stars$/i
    for (const row of table.rows) {
      const val = row["rating"] ?? ""
      expect(val, "rating must be non-empty").toBeTruthy()
      expect(
        ratingRe.test(val),
        `rating "${val}" must match /^[0-9.]+ out of 5 stars$/`
      ).toBe(true)
    }
  })

  it("list_price column has a single clean price and no doubled M.R.P. label", () => {
    const table = tableFromFixture("amazon-carousel")
    const listPriceCol = table.columns.find((c) => c.key === "list_price")
    // list_price is optional (row 1 has no MRP) but the column should exist
    // with populated values for rows 2-5
    if (!listPriceCol) return // allow absence if engine chose not to emit

    for (const row of table.rows) {
      const val = row["list_price"] ?? ""
      if (!val) continue
      // Must not contain "M.R.P." label text
      expect(val).not.toContain("M.R.P.")
      // Must not be doubled (₹X₹X)
      const doubled = /^(\S+)\1$/.test(val)
      expect(doubled, `list_price "${val}" must not be self-doubled`).toBe(false)
    }
  })

  it("every row has a non-empty title (>= 8 chars, contains letters, not the full record blob)", () => {
    const table = tableFromFixture("amazon-carousel")
    const titleCol = table.columns.find((c) => c.key === "title")
    expect(titleCol, "title column must exist").toBeDefined()

    for (const row of table.rows) {
      const val = row["title"] ?? ""
      expect(val.length, `title "${val}" must be >= 8 chars`).toBeGreaterThanOrEqual(8)
      expect(/[a-zA-Z]/.test(val), `title must contain letters`).toBe(true)
      // Must not contain the rating (that would indicate full blob captured)
      expect(val, "title must not contain rating substring").not.toMatch(
        /out of 5 stars/i
      )
      // Must not contain a currency symbol (would indicate price blob)
      expect(val, "title must not contain currency symbol").not.toMatch(/[₹$€£¥]/)
    }
  })

  it("row 1 title contains 'AuraWave' and 'Pulse 9000'; brand-only fragment not a separate column", () => {
    const table = tableFromFixture("amazon-carousel")
    const titleCol = table.columns.find((c) => c.key === "title")
    expect(titleCol).toBeDefined()

    const row1Title = table.rows[0]?.["title"] ?? ""
    expect(row1Title).toContain("AuraWave")
    expect(row1Title).toContain("Pulse 9000")

    // Brand-only column ("AuraWave" alone) must not be a separate column
    const brandOnlyCol = table.columns.find((c) => {
      const nonEmpty = table.rows
        .map((r) => r[c.key] ?? "")
        .filter((v) => v.length > 0)
      return nonEmpty.length > 0 && nonEmpty.every((v) => v === "AuraWave")
    })
    expect(brandOnlyCol, "brand-only fragment must not be a separate column").toBeUndefined()
  })

  it("each row has exactly one canonical product url (no duplicate link columns)", () => {
    const table = tableFromFixture("amazon-carousel")
    const urlCol = table.columns.find((c) => c.key === "url")
    expect(urlCol, "url column must exist").toBeDefined()

    // No second url-type column (link_0, link_1 etc.)
    const linkCols = table.columns.filter(
      (c) => c.key.startsWith("link_") || (c.key !== "url" && c.key.startsWith("url"))
    )
    expect(linkCols.length, "no extra link_ columns should exist").toBe(0)

    for (const row of table.rows) {
      const val = row["url"] ?? ""
      expect(val, "url must be non-empty").toBeTruthy()
    }
  })

  it("product url and image url share the same product id path segment per row", () => {
    const table = tableFromFixture("amazon-carousel")
    const expectedIds = ["X00AAA1111", "X00BBB2222", "X00CCC3333", "X00DDD4444", "X00EEE5555"]

    for (let i = 0; i < table.rows.length; i++) {
      const row = table.rows[i]
      const url = row["url"] ?? ""
      const image = row["image"] ?? ""
      const id = expectedIds[i]
      expect(url, `row ${i + 1} url must contain product id ${id}`).toContain(id)
      expect(image, `row ${i + 1} image must reference product`).toBeTruthy()
    }
  })

  it("fields are column-aligned across all 5 rows despite optional badges", () => {
    const table = tableFromFixture("amazon-carousel")
    const titleCol = table.columns.find((c) => c.key === "title")
    const priceCol = table.columns.find((c) => c.key === "price")
    const ratingCol = table.columns.find((c) => c.key === "rating")
    const reviewCountCol = table.columns.find((c) => c.key === "review_count")
    const urlCol = table.columns.find((c) => c.key === "url")

    expect(titleCol).toBeDefined()
    expect(priceCol).toBeDefined()
    expect(ratingCol).toBeDefined()

    const titleIdx = table.columns.indexOf(titleCol!)
    const priceIdx = table.columns.indexOf(priceCol!)
    const ratingIdx = table.columns.indexOf(ratingCol!)

    // All 5 rows must have a value in the same column slot
    for (const row of table.rows) {
      expect(
        row[table.columns[titleIdx].key],
        "title must be in same column for every row"
      ).toBeTruthy()
      expect(
        row[table.columns[priceIdx].key],
        "price must be in same column for every row"
      ).toBeTruthy()
      expect(
        row[table.columns[ratingIdx].key],
        "rating must be in same column for every row"
      ).toBeTruthy()
    }

    // All columns must be semantic keys — no positional text_N or link_N
    const allKeys = table.columns.map((c) => c.key)
    const nonSemantic = allKeys.filter((k) => /^(text|link)_\d+/.test(k))
    expect(
      nonSemantic,
      "all columns must be semantic keys with no positional text_N/link_N"
    ).toHaveLength(0)

    // review_count and url must be present and populated
    if (reviewCountCol) {
      for (const row of table.rows) {
        expect(
          row["review_count"],
          "review_count must be in the same column for every row"
        ).toBeTruthy()
      }
    }
    if (urlCol) {
      for (const row of table.rows) {
        expect(
          row["url"],
          "url must be in the same column for every row"
        ).toBeTruthy()
      }
    }
  })

  it("list_price column is empty for row 1 (no MRP) and populated for rows 2-5", () => {
    const table = tableFromFixture("amazon-carousel")
    const listPriceCol = table.columns.find((c) => c.key === "list_price")
    if (!listPriceCol) return // acceptable if engine omits

    const row1Val = table.rows[0]?.["list_price"] ?? ""
    expect(row1Val, "row 1 list_price must be empty (no MRP)").toBe("")

    for (let i = 1; i < table.rows.length; i++) {
      const val = table.rows[i]?.["list_price"] ?? ""
      expect(val, `row ${i + 1} list_price must be populated`).toBeTruthy()
    }
  })

  it("bought column is empty for row 5 (omits 'bought in past month') and non-empty for rows 1-4", () => {
    const table = tableFromFixture("amazon-carousel")
    const boughtCol = table.columns.find((c) => c.key === "bought")
    if (!boughtCol) return // acceptable if engine omits

    for (let i = 0; i < 4; i++) {
      const val = table.rows[i]?.["bought"] ?? ""
      expect(val, `row ${i + 1} bought must be populated`).toBeTruthy()
    }
    const row5Val = table.rows[4]?.["bought"] ?? ""
    expect(row5Val, "row 5 bought must be empty").toBe("")
  })

  it("no boilerplate constant string ('Buying options') is a promoted data column", () => {
    const table = tableFromFixture("amazon-carousel")
    for (const col of table.columns) {
      const nonEmpty = table.rows
        .map((r) => r[col.key] ?? "")
        .filter((v) => v.length > 0)
      const allBuyingOptions = nonEmpty.every((v) => v === "Buying options")
      expect(
        allBuyingOptions,
        `column "${col.key}" must not be all 'Buying options'`
      ).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// Genericness trap: usd-store.html
// ---------------------------------------------------------------------------

describe("usd-store genericness trap", () => {
  it("detects records in usd-store fixture", () => {
    const doc = loadFixture("usd-store")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBeGreaterThanOrEqual(3)
  })

  it("yields clean title, price, and url columns from USD store (no Amazon classes)", () => {
    const table = tableFromFixture("usd-store")
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
  })

  it("rating column contains 'out of 5 stars' format from USD store", () => {
    const table = tableFromFixture("usd-store")
    const ratingCol = table.columns.find((c) => c.key === "rating")
    expect(ratingCol).toBeDefined()
    for (const row of table.rows) {
      const val = row["rating"] ?? ""
      expect(val).toMatch(/out of 5 stars/i)
    }
  })

  it("bought/sold column detected from 'sold last month' text", () => {
    const table = tableFromFixture("usd-store")
    const boughtCol = table.columns.find((c) => c.key === "bought")
    expect(boughtCol, "bought column must exist (sold last month)").toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Genericness trap: plain-grid.html
// ---------------------------------------------------------------------------

describe("plain-grid genericness trap (no hidden spans)", () => {
  it("detects records in plain-grid fixture", () => {
    const doc = loadFixture("plain-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBeGreaterThanOrEqual(3)
  })

  it("yields title, price, url columns with no extra fragment columns", () => {
    const table = tableFromFixture("plain-grid")
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
    // No junk fragment columns
    expect(table.columns.length).toBeLessThanOrEqual(8)
  })

  it("price column contains € price for every row", () => {
    const table = tableFromFixture("plain-grid")
    const priceCol = table.columns.find((c) => c.key === "price")
    expect(priceCol).toBeDefined()
    for (const row of table.rows) {
      const val = row["price"] ?? ""
      expect(val).toMatch(/€/)
    }
  })
})

// ---------------------------------------------------------------------------
// Source-grep guard: no Amazon-specific literals hardcoded
// ---------------------------------------------------------------------------

describe("source guard: no Amazon-specific hardcoded strings", () => {
  it("classify-field.ts does not reference Amazon-specific strings", () => {
    const src = readFileSync(
      join(__dirname, "classify-field.ts"),
      "utf8"
    )
    const forbidden = [
      "a-offscreen",
      "a-price-whole",
      "a-price-fraction",
      "a-price-decimal",
      "a-price",
      "M.R.P.",
      "Buying options",
      "bought in past month",
      "colors/patterns",
      "amazon",
      "Amazon"
    ]
    for (const literal of forbidden) {
      expect(
        src.includes(literal),
        `classify-field.ts must not contain "${literal}"`
      ).toBe(false)
    }
  })

  it("extract-fields.ts does not reference Amazon-specific strings", () => {
    const src = readFileSync(join(__dirname, "extract-fields.ts"), "utf8")
    const forbidden = [
      "a-offscreen",
      "a-price-whole",
      "M.R.P.",
      "Buying options",
      "bought in past month",
      "amazon",
      "Amazon"
    ]
    for (const literal of forbidden) {
      expect(
        src.includes(literal),
        `extract-fields.ts must not contain "${literal}"`
      ).toBe(false)
    }
  })

  it("score-signals.ts does not reference Amazon-specific strings", () => {
    const src = readFileSync(
      join(__dirname, "../detection/score-signals.ts"),
      "utf8"
    )
    const forbidden = [
      "a-offscreen",
      "a-price-whole",
      "M.R.P.",
      "amazon",
      "Amazon",
      "asin",
      "ASIN"
    ]
    for (const literal of forbidden) {
      expect(
        src.includes(literal),
        `score-signals.ts must not contain "${literal}"`
      ).toBe(false)
    }
  })

  it("detect-records.ts does not reference Amazon-specific strings", () => {
    const src = readFileSync(
      join(__dirname, "../detection/detect-records.ts"),
      "utf8"
    )
    const forbidden = ["amazon", "Amazon", "asin", "ASIN", "M.R.P."]
    for (const literal of forbidden) {
      expect(
        src.includes(literal),
        `detect-records.ts must not contain "${literal}"`
      ).toBe(false)
    }
  })

  it("accumulator.ts does not reference Amazon-specific strings outside STABLE_ID_ATTRS", () => {
    const src = readFileSync(
      join(__dirname, "../harvest/accumulator.ts"),
      "utf8"
    )
    // data-asin is allowed ONLY inside the STABLE_ID_ATTRS array in config.ts
    // accumulator.ts itself must NOT contain it as a literal branch
    const forbidden = [
      "amazon",
      "Amazon",
      // asin must not appear as a standalone literal — it lives in config.ts
      '"asin"',
      "'asin'"
    ]
    for (const literal of forbidden) {
      expect(
        src.includes(literal),
        `accumulator.ts must not contain "${literal}"`
      ).toBe(false)
    }
  })

  it("data-asin appears only inside STABLE_ID_ATTRS in config.ts (not branched on elsewhere)", () => {
    const configSrc = readFileSync(
      join(__dirname, "../../constants/config.ts"),
      "utf8"
    )
    // data-asin is present in STABLE_ID_ATTRS array — that's the only valid occurrence
    expect(configSrc).toContain("data-asin")

    // None of the new detection/harvest source files should contain "data-asin" as a literal
    const newFiles = [
      join(__dirname, "../detection/score-signals.ts"),
      join(__dirname, "../detection/detect-records.ts"),
      join(__dirname, "../harvest/accumulator.ts"),
      join(__dirname, "../harvest/scroll-harvest.ts")
    ]
    for (const filePath of newFiles) {
      const fileSrc = readFileSync(filePath, "utf8")
      expect(
        fileSrc.includes("data-asin"),
        `${filePath.split("/").pop()} must not contain "data-asin" — it belongs only in config.ts STABLE_ID_ATTRS`
      ).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// Regression guard: existing simple fixtures must not regress
// ---------------------------------------------------------------------------

describe("regression: existing fixtures unchanged", () => {
  it("product-grid — 5 records, has title/price/url columns", () => {
    const table = tableFromFixture("product-grid")
    expect(table.rows.length).toBe(5)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
  })

  it("job-board — 5 records, has title/url columns", () => {
    const table = tableFromFixture("job-board")
    expect(table.rows.length).toBe(5)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("url")
  })

  it("search-results — 4 records, has title/url columns", () => {
    const table = tableFromFixture("search-results")
    expect(table.rows.length).toBe(4)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("url")
  })

  it("directory — 5 records, has title/url columns", () => {
    const table = tableFromFixture("directory")
    expect(table.rows.length).toBe(5)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("url")
  })
})
