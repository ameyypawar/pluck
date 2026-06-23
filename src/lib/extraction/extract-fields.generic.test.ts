// @vitest-environment happy-dom
/**
 * Generic-base + semantic-overlay correctness tests.
 *
 * Covers:
 *   BUG1 — title-drop: bare <h3> not inside an <a> loses title via ?? vs ||
 *   BUG2 — non-ecommerce data loss: company/location/summary/cite/snippet/address/category dropped
 *   BUG3 — misclassification: salary range -> price/list_price split, year -> review_count, version -> rating
 *
 * Plus no-regression guards for all existing fixtures.
 */

import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
import { detectRecords } from "../detection/detect-records"
import { extractRow, isPlaceholderImage } from "./extract-fields"
import { buildTable } from "./infer-columns"

// ---------------------------------------------------------------------------
// Value-presence helpers (key-agnostic — robust to whatever structural key
// the engine assigns)
// ---------------------------------------------------------------------------

const cellsOf = (row: Record<string, string>): string[] => Object.values(row)

const rowHasValue = (row: Record<string, string>, needle: string): boolean =>
  cellsOf(row).some((v) => typeof v === "string" && v.includes(needle))

const tableHasValueInEveryRow = (
  table: ReturnType<typeof buildTable>,
  needle: string
): boolean => table.rows.every((r) => rowHasValue(r, needle))

function tableFromFixture(name: string) {
  const doc = loadFixture(name)
  const result = detectRecords(doc.body)
  expect(result.chosen, `detection must find records in ${name}`).not.toBeNull()
  return buildTable(result.chosen!.records)
}

// ---------------------------------------------------------------------------
// BUG1 — bare <h3> title captured (bare-heading-grid.html)
// ---------------------------------------------------------------------------

describe("BUG1: bare heading title captured", () => {
  it("detects 4 records from bare-heading-grid", () => {
    const doc = loadFixture("bare-heading-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(4)
  })

  it("bare <h3> name appears in some cell for every record", () => {
    const t = tableFromFixture("bare-heading-grid")
    expect(t.rows.length).toBe(4)
    const names = [
      "Acme Wireless Keyboard",
      "Nimbus Mechanical Mouse",
      "Volt USB-C Hub",
      "Pulse Webcam Pro"
    ]
    t.rows.forEach((r, i) => {
      expect(
        Object.values(r).some((v) => v.includes(names[i])),
        `row ${i}: title '${names[i]}' must appear in some cell`
      ).toBe(true)
    })
  })

  it("price still present for every record", () => {
    const t = tableFromFixture("bare-heading-grid")
    t.rows.forEach((r) => {
      expect(rowHasValue(r, "$"), "price must survive in every row").toBe(true)
    })
  })

  it("url starts with https://shop.example.com/p/ for every record", () => {
    const t = tableFromFixture("bare-heading-grid")
    t.rows.forEach((r) => {
      expect(
        Object.values(r).some((v) => v.startsWith("https://shop.example.com/p/")),
        "url must be present for every row"
      ).toBe(true)
    })
  })

  it("direct unit: extractRow on bare-h3 card captures heading as title", () => {
    const doc = new DOMParser().parseFromString(
      '<div class="card"><h3>Acme Wireless Keyboard</h3>' +
        '<a href="https://shop.example.com/p/kb-100"><img src="https://img.example.com/kb-100.jpg"></a>' +
        "<span>$29.99</span></div>",
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    expect(
      Object.values(row).some((v) => v.includes("Acme Wireless Keyboard")),
      "heading text must be captured in some cell"
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// BUG2 — non-ecommerce data completeness (existing fixtures)
// ---------------------------------------------------------------------------

describe("BUG2: job-board completeness (existing fixture)", () => {
  it("company TechCo survives in row 0", () => {
    const t = tableFromFixture("job-board")
    expect(rowHasValue(t.rows[0], "TechCo")).toBe(true)
  })

  it("location survives in each row", () => {
    const t = tableFromFixture("job-board")
    const locs = ["Remote", "San Francisco, CA", "New York, NY", "Remote", "Austin, TX"]
    t.rows.forEach((r, i) => {
      expect(
        rowHasValue(r, locs[i]),
        `row ${i}: location '${locs[i]}' must survive`
      ).toBe(true)
    })
  })

  it("summary survives in rows 0 and 4", () => {
    const t = tableFromFixture("job-board")
    expect(rowHasValue(t.rows[0], "scalable distributed systems")).toBe(true)
    expect(rowHasValue(t.rows[4], "Kubernetes clusters")).toBe(true)
  })
})

describe("BUG2: search-results completeness (existing fixture)", () => {
  it("cite value survives in row 0", () => {
    const t = tableFromFixture("search-results")
    expect(rowHasValue(t.rows[0], "github.com/example/tool-alpha")).toBe(true)
  })

  it("snippet survives in rows 0 and 3", () => {
    const t = tableFromFixture("search-results")
    expect(rowHasValue(t.rows[0], "extensible command-line toolkit")).toBe(true)
    expect(rowHasValue(t.rows[3], "DuckDB compiled to WASM")).toBe(true)
  })
})

describe("BUG2: directory completeness (existing fixture)", () => {
  it("address survives in rows 0 and 1", () => {
    const t = tableFromFixture("directory")
    expect(rowHasValue(t.rows[0], "12 Oak Street, Downtown")).toBe(true)
    expect(rowHasValue(t.rows[1], "88 Waterfront Ave, Downtown")).toBe(true)
  })

  it("category survives including entity-decoded values", () => {
    const t = tableFromFixture("directory")
    expect(rowHasValue(t.rows[0], "Vegetarian")).toBe(true)
    // "Coffee &amp; Brunch" must be decoded to "Coffee & Brunch"
    expect(rowHasValue(t.rows[2], "Coffee & Brunch")).toBe(true)
    expect(rowHasValue(t.rows[2], "Coffee &amp; Brunch")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// BUG2 — rich-job-board.html (new fixture)
// ---------------------------------------------------------------------------

describe("BUG2: rich-job-board completeness (new fixture)", () => {
  it("every row has at least 5 cells", () => {
    const t = tableFromFixture("rich-job-board")
    t.rows.forEach((r, i) => {
      expect(
        cellsOf(r).length,
        `row ${i} must have >= 5 cells`
      ).toBeGreaterThanOrEqual(5)
    })
  })

  it("company, location, and summary survive in row 0", () => {
    const t = tableFromFixture("rich-job-board")
    expect(rowHasValue(t.rows[0], "Globex Corporation")).toBe(true)
    // em-dash U+2014 (as in the fixture)
    expect(rowHasValue(t.rows[0], "Remote — United States")).toBe(true)
    expect(rowHasValue(t.rows[0], "distributed payments platform")).toBe(true)
  })

  it("company, location, summary are three distinct cell values in row 0", () => {
    const t = tableFromFixture("rich-job-board")
    const r0 = t.rows[0]
    const distinct = new Set(cellsOf(r0))
    expect([...distinct].some((v) => v.includes("Globex"))).toBe(true)
    expect(
      [...distinct].some((v) => v.includes("Austin") || v.includes("United States"))
    ).toBe(true)
    expect([...distinct].some((v) => v.includes("payments platform"))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// BUG3 — salary range atomic (rich-job-board.html)
// ---------------------------------------------------------------------------

describe("BUG3: salary range is one atomic cell (rich-job-board)", () => {
  it("full salary range survives in one cell, not split", () => {
    const t = tableFromFixture("rich-job-board")
    const r0 = t.rows[0]
    const salaryCell = Object.values(r0).find(
      (v) => v.includes("$150k") && v.includes("$200k")
    )
    expect(salaryCell, "full salary range must live in one cell").toBeDefined()
    // Neither endpoint alone as a separate cell
    expect(Object.values(r0).includes("$150k")).toBe(false)
    expect(Object.values(r0).includes("$200k")).toBe(false)
  })

  it("salary range is NOT exported in a price column (not ecommerce price)", () => {
    const t = tableFromFixture("rich-job-board")
    // If a 'price' column exists, it must not contain salary ranges
    const priceCol = t.columns.find((c) => c.key === "price")
    if (priceCol) {
      for (const row of t.rows) {
        const v = row["price"] ?? ""
        // salary range: contains 'k' and '–'
        expect(
          v.includes("k") && v.includes("–"),
          `price col must not contain salary range: '${v}'`
        ).toBe(false)
      }
    }
    // list_price must not exist (no sale/original split from salary range)
    expect(t.columns.find((c) => c.key === "list_price")).toBeUndefined()
  })

  it("direct unit: two separate currency leaves must not become price+list_price", () => {
    const doc = new DOMParser().parseFromString(
      '<li><h2><a href="/j/2">Role Title Here</a></h2><span>$120k</span><span>$340k</span></li>',
      "text/html"
    )
    const li = doc.body.firstElementChild!
    const row = extractRow(li)
    expect(
      row["list_price"],
      "a numeric range must not be split into a list_price/original-price"
    ).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// BUG3 — year must NOT be review_count (rich-job-board.html)
// ---------------------------------------------------------------------------

describe("BUG3: year must not hijack review_count (rich-job-board)", () => {
  it("no review_count cell contains a 4-digit year", () => {
    const t = tableFromFixture("rich-job-board")
    const rcCol = t.columns.find((c) => c.key === "review_count")
    if (rcCol) {
      for (const row of t.rows) {
        const v = row["review_count"] ?? ""
        expect(
          /^(19|20)\d{2}$/.test(v),
          `year ${v} must not be review_count`
        ).toBe(false)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// BUG3 — real review count wins over preceding year (mixed-numerics.html)
// ---------------------------------------------------------------------------

describe("BUG3: real review count wins over preceding year (mixed-numerics)", () => {
  it("genuine review counts survive in some cell for all rows", () => {
    const t = tableFromFixture("mixed-numerics")
    const counts = ["1,634", "982", "2,415", "771"]
    t.rows.forEach((r, i) => {
      expect(
        Object.values(r).some((v) => v.includes(counts[i])),
        `real review count ${counts[i]} must survive`
      ).toBe(true)
    })
  })

  it("no review_count column cell is a 4-digit year", () => {
    const t = tableFromFixture("mixed-numerics")
    const rcCol = t.columns.find((c) => c.key === "review_count")
    if (rcCol) {
      t.rows.forEach((r) => {
        expect(/^(19|20)\d{2}$/.test(r["review_count"] ?? "")).toBe(false)
      })
    }
  })
})

// ---------------------------------------------------------------------------
// BUG3 — bare version decimal must NOT be 'rating' (mixed-numerics.html)
// ---------------------------------------------------------------------------

describe("BUG3: bare version decimal not classified as rating (mixed-numerics)", () => {
  it("version numbers are not exported as rating", () => {
    const t = tableFromFixture("mixed-numerics")
    const ratingCol = t.columns.find((c) => c.key === "rating")
    if (ratingCol) {
      const versions = ["4.2", "3.5", "2.8", "5.1"]
      t.rows.forEach((r, i) => {
        expect(
          r["rating"],
          `version ${versions[i]} must not be a star rating`
        ).not.toBe(versions[i])
      })
    }
  })
})

// ---------------------------------------------------------------------------
// No-regression: amazon-carousel stays clean
// ---------------------------------------------------------------------------

describe("no-regression: amazon-carousel", () => {
  it("stays ~8 clean semantic columns (6–10 range)", () => {
    const t = tableFromFixture("amazon-carousel")
    expect(t.rows.length).toBe(5)
    expect(t.columns.length).toBeGreaterThanOrEqual(6)
    expect(t.columns.length).toBeLessThanOrEqual(10)
  })

  it("no positional fragment columns (text_N / link_N / field_N / col_N)", () => {
    const t = tableFromFixture("amazon-carousel")
    const nonSemantic = t.columns
      .map((c) => c.key)
      .filter((k) => /^(text|link|field|col)_?\d+$/.test(k))
    expect(nonSemantic).toHaveLength(0)
  })

  it("price column has no self-doubled value", () => {
    const t = tableFromFixture("amazon-carousel")
    const priceCol = t.columns.find((c) => c.key === "price")
    expect(priceCol).toBeDefined()
    for (const row of t.rows) {
      const v = row["price"] ?? ""
      if (!v) continue
      expect(/^(\S+)\1$/.test(v), `price ${v} must not be self-doubled`).toBe(false)
      expect((v.match(/[₹$€£¥]/g) ?? []).length).toBeLessThanOrEqual(1)
    }
  })

  it("title stays clean for all 5 rows (no blob, no price/rating bleed)", () => {
    const t = tableFromFixture("amazon-carousel")
    const titleCol = t.columns.find((c) => c.key === "title")
    expect(titleCol).toBeDefined()
    for (const row of t.rows) {
      const v = row["title"] ?? ""
      expect(v.length).toBeGreaterThanOrEqual(8)
      expect(/out of 5 stars/i.test(v)).toBe(false)
      expect(/[₹$€£¥]/.test(v)).toBe(false)
    }
    expect(t.rows[0]?.["title"] ?? "").toContain("AuraWave")
    expect(t.rows[0]?.["title"] ?? "").toContain("Pulse 9000")
  })

  it("rating column strictly the star phrase for all rows", () => {
    const t = tableFromFixture("amazon-carousel")
    const ratingCol = t.columns.find((c) => c.key === "rating")
    expect(ratingCol).toBeDefined()
    for (const row of t.rows) {
      expect(/^[\d.]+ out of 5 stars$/i.test(row["rating"] ?? "")).toBe(true)
    }
  })

  it("review_count populated and never a year", () => {
    const t = tableFromFixture("amazon-carousel")
    const rcCol = t.columns.find((c) => c.key === "review_count")
    if (rcCol) {
      for (const row of t.rows) {
        const v = row["review_count"] ?? ""
        expect(v).toBeTruthy()
        expect(/^(19|20)\d{2}$/.test(v)).toBe(false)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// No-regression: product-grid (description also survives now)
// ---------------------------------------------------------------------------

describe("no-regression: product-grid", () => {
  it("5 records, has title/price/url columns with correct values", () => {
    const t = tableFromFixture("product-grid")
    expect(t.rows.length).toBe(5)
    const keys = t.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
    for (const row of t.rows) {
      expect((row["price"] ?? "").includes("$")).toBe(true)
      expect(row["title"]).toBeTruthy()
    }
  })

  it("description text survives in some cell (completeness fix)", () => {
    const t = tableFromFixture("product-grid")
    // Row 0 has "A sturdy widget for everyday use."
    expect(rowHasValue(t.rows[0], "A sturdy widget for everyday use.")).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// No-regression: plain-grid (€ prices, bare <h3> with anchor)
// ---------------------------------------------------------------------------

describe("no-regression: plain-grid", () => {
  it("records detected, has title/price/url, <= 8 columns", () => {
    const t = tableFromFixture("plain-grid")
    expect(t.rows.length).toBeGreaterThanOrEqual(3)
    const keys = t.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
    for (const row of t.rows) {
      expect(/€/.test(row["price"] ?? "")).toBe(true)
    }
    expect(t.columns.length).toBeLessThanOrEqual(8)
  })
})

// ---------------------------------------------------------------------------
// No-regression: usd-store (List: price, sold last month)
// ---------------------------------------------------------------------------

describe("no-regression: usd-store", () => {
  it("has title/price/url, rating out-of-5, bought column", () => {
    const t = tableFromFixture("usd-store")
    const keys = t.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("url")
    const ratingCol = t.columns.find((c) => c.key === "rating")
    if (ratingCol) {
      for (const row of t.rows) {
        expect(/out of 5 stars/i.test(row["rating"] ?? "")).toBe(true)
      }
    }
    expect(t.columns.find((c) => c.key === "bought")).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Group B: pickImageSrc — data-srcset, <picture>, placeholder→"" behaviour
// ---------------------------------------------------------------------------

describe("pickImageSrc — data-srcset yields real URL", () => {
  it("prefers data-srcset over placeholder src", () => {
    const doc = new DOMParser().parseFromString(
      `<div><img data-srcset="https://cdn.example.com/p/1.jpg 1x, https://cdn.example.com/p/1@2x.jpg 2x"
                src="data:image/gif;base64,R0lGODlh" /></div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    expect(row["image"]).toBe("https://cdn.example.com/p/1.jpg")
  })
})

describe("pickImageSrc — <picture> source srcset", () => {
  it("extracts first srcset candidate from <picture><source> when img has no src", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <picture>
          <source srcset="https://cdn.example.com/webp/item.webp" type="image/webp" />
          <img src="" alt="Product Alpha Deluxe Edition 500ml" />
        </picture>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    expect(row["image"]).toBe("https://cdn.example.com/webp/item.webp")
  })

  it("extracts data-srcset from <picture><source> (lazy picture pattern)", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <picture>
          <source data-srcset="https://cdn.example.com/lazy/item.jpg 400w" type="image/jpeg" />
          <img src="data:image/gif;base64,R0lGODlh" alt="Lazy Product Name" />
        </picture>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    expect(row["image"]).toBe("https://cdn.example.com/lazy/item.jpg")
  })
})

describe("pickImageSrc — placeholder → empty string", () => {
  it("returns no image field when img has only a data: src and no real fallback", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" />
        <span>Product name here for detection</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    // No real image URL available — image key should be absent or empty
    expect(row["image"] ?? "").toBe("")
  })

  it("returns no image field for 1x1 placeholder URL", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <img src="https://static.example.com/1x1.gif" />
        <span>Some product title text</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    expect(row["image"] ?? "").toBe("")
  })
})

describe("isPlaceholderImage", () => {
  it("returns true for empty string", () => {
    expect(isPlaceholderImage("")).toBe(true)
  })

  it("returns true for data: URI", () => {
    expect(isPlaceholderImage("data:image/gif;base64,R0lGODlh")).toBe(true)
  })

  it("returns true for 1x1.gif URL", () => {
    expect(isPlaceholderImage("https://static.example.com/1x1.gif")).toBe(true)
  })

  it("returns true for /placeholder.png", () => {
    expect(isPlaceholderImage("https://static.example.com/placeholder.png")).toBe(true)
  })

  it("returns false for a real image URL", () => {
    expect(isPlaceholderImage("https://cdn.example.com/products/img-001.jpg")).toBe(false)
  })

  it("returns false for a CDN URL that contains '1x1' in path but is a real image", () => {
    // e.g. /sets/1x1-abc.jpg — NOT a 1x1 placeholder (different pattern)
    expect(isPlaceholderImage("https://cdn.example.com/sets/1x1-abc.jpg")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// pickImageSrc — currentSrc (painted lazy image, real-browser path)
//
// NOTE: happy-dom does not simulate browser lazy-loading, so `img.currentSrc`
// is not settable/readable as a real URL via DOMParser in this environment.
// The defensive-read path (currentSrc ?? "") is exercised below to confirm it
// does not throw and does not regress the existing srcset/data-src paths.
// The actual in-view export fix (placeholder src + real currentSrc → real URL)
// is covered by the e2e harness against real Chromium where lazy images paint.
// ---------------------------------------------------------------------------

describe("pickImageSrc — currentSrc defensive read does not throw", () => {
  it("img with placeholder src and data-srcset: data-srcset still wins (no throw)", () => {
    // Verifies the currentSrc guard does not break the existing data-srcset path.
    const doc = new DOMParser().parseFromString(
      `<div><img data-srcset="https://cdn.example.com/p/lazy.jpg 1x"
                src="data:image/gif;base64,R0lGODlh" /></div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    // data-srcset must still win; no throw from reading currentSrc
    expect(row["image"]).toBe("https://cdn.example.com/p/lazy.jpg")
  })

  it("img with placeholder src and no real attrs: image absent or empty (no throw)", () => {
    // currentSrc is "" / undefined in happy-dom — must not throw, must not
    // accidentally return a placeholder.
    const doc = new DOMParser().parseFromString(
      `<div>
        <img src="data:image/gif;base64,R0lGODlh" />
        <span>Some product title text for detection</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    let row: Record<string, string> | undefined
    expect(() => {
      row = extractRow(card)
    }).not.toThrow()
    expect(row!["image"] ?? "").toBe("")
  })
})

// ---------------------------------------------------------------------------
// Global column-count sanity (all fixtures <= 12 columns)
// ---------------------------------------------------------------------------

describe("global column-count sanity", () => {
  const fixtures = [
    "amazon-carousel",
    "product-grid",
    "plain-grid",
    "usd-store",
    "rich-job-board",
    "mixed-numerics",
    "bare-heading-grid",
    "job-board",
    "search-results",
    "directory"
  ]

  for (const name of fixtures) {
    it(`${name}: <= 12 columns, all columns populated in >= 1 row`, () => {
      const t = tableFromFixture(name)
      expect(
        t.columns.length,
        `${name} column count must be <= 12`
      ).toBeLessThanOrEqual(12)
      t.columns.forEach((c) => {
        const populated = t.rows.filter((r) => (r[c.key] ?? "").length > 0).length
        expect(
          populated,
          `${name} col ${c.key} must be populated in >= 1 row`
        ).toBeGreaterThanOrEqual(1)
      })
    })
  }
})

// ---------------------------------------------------------------------------
// img.alt title guard — marketing alt rejected, real h3 title wins
//
// STEP 3: when a record has:
//   - a real <h3> product title as visible text
//   - an img.alt containing marketing/promotional copy
// the title must come from the <h3>, NOT the marketing alt.
//
// Also validates the positive case: when img.alt IS a real product name
// (amazon-deals pattern where the name is only in alt), it is kept.
// ---------------------------------------------------------------------------

describe("img.alt title guard — marketing alt rejected in favour of h3 title", () => {
  it("marketing alt ending in '!' is rejected; real h3 title wins", () => {
    // Record has a real product title in <h3> but img.alt is promotional copy.
    // The alt ends with '!' — a clear marketing-copy signal.
    const doc = new DOMParser().parseFromString(
      `<div class="card">
        <img src="/banner.jpg" alt="Best deal of the year! Limited time offer save big on all electronics!">
        <a href="/products/headset-pro-700"><h3>Vertex Headset Pro 700 Wireless Noise-Cancelling</h3></a>
        <span class="price">$129</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)

    // Title must be the <h3>, not the marketing alt
    expect(row["title"], "title should be the h3 product name").toBe(
      "Vertex Headset Pro 700 Wireless Noise-Cancelling"
    )

    // Marketing alt must NOT appear anywhere in the row
    expect(
      Object.values(row).some((v) => v.includes("Best deal of the year")),
      "marketing alt text must not appear in any row cell"
    ).toBe(false)
  })

  it("marketing alt with 'limited time offer' phrase is rejected; real h3 title wins", () => {
    const doc = new DOMParser().parseFromString(
      `<div class="card">
        <img src="/promo.jpg" alt="Limited time offer on premium home appliances get yours today">
        <a href="/products/air-purifier-x200"><h3>AirClean Pro X200 HEPA Air Purifier 500 sq ft</h3></a>
        <span class="price">$249</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)

    expect(row["title"], "title should be the h3 product name").toBe(
      "AirClean Pro X200 HEPA Air Purifier 500 sq ft"
    )

    expect(
      Object.values(row).some((v) => v.includes("Limited time offer")),
      "promo phrase alt must not appear in any row cell"
    ).toBe(false)
  })

  it("badge-like alt with '% off' pattern is rejected; visible anchor title wins", () => {
    const doc = new DOMParser().parseFromString(
      `<div class="card">
        <a href="/products/smartwatch-z5">
          <img src="/badge.jpg" alt="40% off limited deal">
          <span class="product-title">Pulse Z5 Smartwatch AMOLED Display Bluetooth Calling</span>
        </a>
        <span class="price">₹1,999</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)

    // Title must be the anchor text, not the badge alt
    expect(
      row["title"],
      "title should be the product name in anchor span"
    ).toBe("Pulse Z5 Smartwatch AMOLED Display Bluetooth Calling")

    expect(
      Object.values(row).some((v) => v.includes("40% off")),
      "badge alt must not appear in any row cell"
    ).toBe(false)
  })

  it("genuine product-name alt survives (amazon-deals pattern: alt is the real product name)", () => {
    // amazon-deals pattern: the product name is ONLY in img.alt (not in visible text);
    // the visible anchor text is a deal badge. The alt must NOT be rejected.
    const doc = new DOMParser().parseFromString(
      `<div class="card">
        <a href="/dp/B0CMXYZ123">
          <img src="/prod.jpg" alt="OnePlus Nord CE6 Lite 8GB+128GB Hyper Black Dimensity 7400 Apex Processor">
          <span class="badge" aria-hidden="true">15% off</span>
        </a>
        <span class="price">₹15,999</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)

    // The img.alt IS the real product name — it must be selected as title
    expect(
      row["title"],
      "genuine product-name alt should be selected as title"
    ).toContain("OnePlus Nord CE6 Lite")

    // The badge "15% off" must not be the title
    expect(
      row["title"],
      "badge text must not be the title"
    ).not.toContain("15% off")
  })
})

// ---------------------------------------------------------------------------
// Issue #2 — lazy-grid image column not dropped (presence marker)
//
// When every <img> in a record is a placeholder (data: URI / LQIP) at detect
// time, pickImageSrc returns "" for all of them. The fix emits row["image"] = ""
// as a presence marker so inferColumns keeps the image column alive.
//
// Gate (a): record with placeholder-only <img> → image key present, value ""
//           AND buildTable([record]).columns includes "image".
// Gate (b): text-only record (NO <img>) → NO image column (marker must not leak).
// ---------------------------------------------------------------------------

describe("issue #2: lazy-grid image presence marker", () => {
  it("(a) placeholder-only img: row has image key with empty value", () => {
    const doc = new DOMParser().parseFromString(
      `<div class="card">
        <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" />
        <a href="https://shop.example.com/p/lazy-1"><span>Lazy Product Alpha</span></a>
        <span class="price">$49.99</span>
      </div>`,
      "text/html"
    )
    const card = doc.body.firstElementChild!
    const row = extractRow(card)
    // Key must be present (presence marker for inferColumns)
    expect(Object.prototype.hasOwnProperty.call(row, "image")).toBe(true)
    // Value must be empty — no real URL yet
    expect(row["image"]).toBe("")
  })

  it("(a) buildTable on a set of placeholder-only-img records includes image column", () => {
    const makeCard = (id: number) => {
      const doc = new DOMParser().parseFromString(
        `<div class="card">
          <img src="data:image/gif;base64,R0lGODlh" />
          <a href="https://shop.example.com/p/${id}"><span>Product ${id}</span></a>
          <span class="price">$${id}.99</span>
        </div>`,
        "text/html"
      )
      return doc.body.firstElementChild!
    }
    const records = [1, 2, 3].map(makeCard)
    const table = buildTable(records)
    const colKeys = table.columns.map((c) => c.key)
    expect(colKeys).toContain("image")
  })

  it("(b) text-only record with no <img> does NOT get an image column", () => {
    const doc = new DOMParser().parseFromString(
      `<li>
        <a href="https://news.ycombinator.com/item?id=12345">Show HN: Some cool project that does things</a>
        <span class="sitestr">github.com/example</span>
      </li>`,
      "text/html"
    )
    const record = doc.body.firstElementChild!
    const row = extractRow(record)
    // No <img> in record — must not gain a spurious image key
    expect(Object.prototype.hasOwnProperty.call(row, "image")).toBe(false)

    // buildTable must also produce no image column for a set of text-only records
    const makeTextRecord = (i: number) => {
      const d = new DOMParser().parseFromString(
        `<li>
          <a href="https://news.ycombinator.com/item?id=${i}">Story title number ${i} about programming</a>
          <span class="sitestr">example.com</span>
        </li>`,
        "text/html"
      )
      return d.body.firstElementChild!
    }
    const records = [1, 2, 3].map(makeTextRecord)
    const table = buildTable(records)
    const colKeys = table.columns.map((c) => c.key)
    expect(colKeys).not.toContain("image")
  })
})
