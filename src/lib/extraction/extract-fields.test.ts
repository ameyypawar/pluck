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
  it("extracts anchor hrefs as link_N keys", () => {
    const doc = new DOMParser().parseFromString(
      `<li><a href="/products/widget-a">Widget A</a></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["link_0"]).toContain("/products/widget-a")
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
    expect(row["image_0"]).toBe("https://cdn.example.com/real.jpg")
  })

  it("falls back to src when data-src is absent", () => {
    const doc = new DOMParser().parseFromString(
      `<li><img src="https://cdn.example.com/photo.jpg" /></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["image_0"]).toBe("https://cdn.example.com/photo.jpg")
  })

  it("skips data-uri placeholder src", () => {
    const doc = new DOMParser().parseFromString(
      `<li><img src="data:image/gif;base64,R0lGODlh" /></li>`,
      "text/html"
    )
    const li = doc.querySelector("li")!
    const row = extractRow(li)
    expect(row["image_0"]).toBeUndefined()
  })
})

describe("extractRow — product-grid fixture", () => {
  it("extracts a link and price text from a product card", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    const firstRecord = result.chosen!.records[0]
    const row = extractRow(firstRecord)

    // Should have at least one link
    expect(row["link_0"]).toBeTruthy()
    // Should contain price text somewhere
    const values = Object.values(row)
    const hasPrice = values.some((v) => v.includes("$"))
    expect(hasPrice).toBe(true)
  })
})

describe("extractRow — directory fixture with HTML entities", () => {
  it("decodes HTML entities in extracted text values", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)

    // Plaza Café has "Coffee &amp; Brunch" in a span — find it
    const records = result.chosen!.records
    const plazaRecord = records.find((r) =>
      r.textContent?.includes("Plaza Café")
    )
    expect(plazaRecord).toBeDefined()

    const row = extractRow(plazaRecord!)
    const values = Object.values(row)
    // The entity-decoded value should contain & not &amp;
    const categoryValue = values.find((v) => v.includes("Coffee"))
    expect(categoryValue).toBeTruthy()
    expect(categoryValue).toContain("&")
    expect(categoryValue).not.toContain("&amp;")
  })
})
