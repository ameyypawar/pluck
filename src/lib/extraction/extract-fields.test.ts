// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"

import { detectRecords } from "../detection/detect-records"
import { decodeEntities, extractRow } from "./extract-fields"

describe("decodeEntities", () => {
  it("decodes &amp; to &", () => {
    expect(decodeEntities("Coffee &amp; Brunch")).toBe("Coffee & Brunch")
  })

  it("decodes &quot; to double-quote", () => {
    expect(decodeEntities("She said &quot;hello&quot;")).toBe(
      'She said "hello"'
    )
  })

  it("decodes &lt; and &gt;", () => {
    expect(decodeEntities("&lt;div&gt;")).toBe("<div>")
  })

  it("returns empty string for empty input", () => {
    expect(decodeEntities("")).toBe("")
  })

  it("returns plain text unchanged", () => {
    expect(decodeEntities("hello world")).toBe("hello world")
  })
})

describe("extractRow — link extraction", () => {
  it("extracts anchor href as canonical url key", () => {
    const doc = new DOMParser().parseFromString(
      `<li><a href="/products/widget-a">Widget A</a></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["url"]).toContain("/products/widget-a")
  })
})

describe("extractRow — image extraction", () => {
  it("prefers data-src over src for lazy-loaded images", () => {
    const doc = new DOMParser().parseFromString(
      `<li><img data-src="https://cdn.example.com/real.jpg" src="data:image/gif;base64,R0lGOD" /></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["image"]).toBe("https://cdn.example.com/real.jpg")
  })

  it("falls back to src when data-src is absent", () => {
    const doc = new DOMParser().parseFromString(
      `<li><img src="https://cdn.example.com/photo.jpg" /></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["image"]).toBe("https://cdn.example.com/photo.jpg")
  })

  it("emits empty-string presence marker when only img has placeholder src (issue #2)", () => {
    // With the lazy-grid fix, a record that contains an <img> but whose only src
    // is a data: placeholder now emits row["image"] = "" as a presence marker so
    // inferColumns keeps the image column alive for the scroll-harvest upgrade path.
    const doc = new DOMParser().parseFromString(
      `<li><img src="data:image/gif;base64,R0lGODlh" /></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["image"]).toBe("")
  })
})

describe("extractRow — product-grid fixture", () => {
  it("extracts a canonical url and price from a product card", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    const firstRecord = result.chosen!.records[0]
    const row = extractRow(firstRecord)

    // Should have a canonical url
    expect(row["url"]).toBeTruthy()
    // Should have a price field
    expect(row["price"]).toBeTruthy()
    expect(row["price"]).toContain("$")
  })
})

describe("extractRow — directory fixture with HTML entities", () => {
  it("decodes HTML entities in extracted text values", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)

    // "Harbor &amp; Grill" has an entity in the anchor text — find it
    const records = result.chosen!.records
    const harborRecord = records.find((r) =>
      r.textContent?.includes("Harbor")
    )
    expect(harborRecord).toBeDefined()

    const row = extractRow(harborRecord!)
    // Title is captured from the anchor and entity-decoded
    const titleValue = row["title"]
    expect(titleValue).toBeTruthy()
    expect(titleValue).toContain("&")
    expect(titleValue).not.toContain("&amp;")
  })
})
