// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
import { buildTable } from "~src/lib/extraction/infer-columns"

import { detectRecords } from "./detect-records"

// Helper: build a CandidateSummary-like object with enriched fields
function enrichSummary(candidate: ReturnType<typeof detectRecords>["candidates"][0]) {
  const SAMPLE = 5
  const sample = candidate.records.slice(0, SAMPLE)
  const table = buildTable(sample)
  const fields = table.columns.map((c) => c.key)
  const firstRow = table.rows[0] ?? {}
  const contentSample =
    firstRow["title"] ||
    firstRow["url"] ||
    Object.values(firstRow).find((v) => v && v.length > 0) ||
    ""
  return { fields, contentSample, recordCount: candidate.records.length, score: candidate.score }
}

describe("detectRecords — product-grid fixture", () => {
  it("detects 5 product cards as chosen candidate", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("chosen signature comes from the product list items", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    // Each product card is an LI with IMG, H2, P, P children → LI|IMG,H2,P,P
    expect(result.chosen!.signature).toMatch(/^LI\|/)
  })

  it("does not choose a candidate inside nav or footer", () => {
    const doc = loadFixture("product-grid")
    const result = detectRecords(doc.body)
    // nav has 3 anchor children but should be prefiltered
    const chosenContainer = result.chosen!.container
    expect(chosenContainer.closest("nav")).toBeNull()
    expect(chosenContainer.closest("footer")).toBeNull()
  })
})

describe("detectRecords — job-board fixture", () => {
  it("detects 5 job listings as chosen candidate", () => {
    const doc = loadFixture("job-board")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("chosen signature is from the job list items", () => {
    const doc = loadFixture("job-board")
    const result = detectRecords(doc.body)
    expect(result.chosen!.signature).toMatch(/^LI\|/)
  })
})

describe("detectRecords — search-results fixture", () => {
  it("detects 4 search result items as chosen candidate", () => {
    const doc = loadFixture("search-results")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    // The OL contains 4 result items
    expect(result.chosen!.records.length).toBe(4)
  })
})

describe("detectRecords — directory fixture", () => {
  it("detects 5 directory entries as chosen candidate", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("chosen signature is from the directory-entry divs", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)
    // Each entry is a DIV with H3, ADDRESS, SPAN, SPAN
    expect(result.chosen!.signature).toMatch(/^DIV\|/)
  })

  it("nav with aria-hidden is excluded from candidates", () => {
    const doc = loadFixture("directory")
    const result = detectRecords(doc.body)
    const allContainers = result.candidates.map((c) => c.container)
    // The aria-hidden nav's UL should not appear as a container
    for (const container of allContainers) {
      expect(container.closest("[aria-hidden=true]")).toBeNull()
    }
  })
})

describe("detectRecords — ad-heavy-sidebar fixture (prefilter tuning)", () => {
  it("detects the article list as the top candidate, not the ad blocks", () => {
    const doc = loadFixture("ad-heavy-sidebar")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("top candidate is the article list (LI items), not advert-inner divs", () => {
    const doc = loadFixture("ad-heavy-sidebar")
    const result = detectRecords(doc.body)
    // The advert-block DIVs contain .advert-inner children — they should NOT
    // be the top candidate because they are inside an aside with advert-block class
    const chosenContainer = result.chosen!.container
    expect(chosenContainer.closest("aside")).toBeNull()
  })

  it("aria-hidden nav is excluded from candidates", () => {
    const doc = loadFixture("ad-heavy-sidebar")
    const result = detectRecords(doc.body)
    for (const c of result.candidates) {
      expect(c.container.closest("[aria-hidden=true]")).toBeNull()
    }
  })
})

describe("detectRecords — ad-injected-list fixture (prefilter tuning)", () => {
  it("detects the listing cards as the top candidate", () => {
    const doc = loadFixture("ad-injected-list")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
  })

  it("top candidate is NOT inside an ad container", () => {
    const doc = loadFixture("ad-injected-list")
    const result = detectRecords(doc.body)
    const chosen = result.chosen!
    expect(chosen.container.closest(".ad-slot")).toBeNull()
    expect(chosen.container.closest(".advert-block")).toBeNull()
  })

  it("no candidate has adsbygoogle elements as records", () => {
    const doc = loadFixture("ad-injected-list")
    const result = detectRecords(doc.body)
    for (const c of result.candidates) {
      for (const record of c.records) {
        expect(record.tagName.toLowerCase()).not.toBe("ins")
      }
    }
  })
})

// ---------------------------------------------------------------------------
// DEFECT-1: wrong list chosen — amazon-deals fixture
// ---------------------------------------------------------------------------

describe("detectRecords — amazon-deals fixture (DEFECT-1: chip-bar vs product grid)", () => {
  it("chosen is the product grid (container.className === 'grid'), NOT the chip-bar", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.container.className).toBe("grid")
  })

  it("chosen has 10 watch cards, NOT 28 department chips", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    expect(result.chosen!.records.length).toBe(10)
  })

  it("chosen signature starts with 'DIV|A' (product card), NOT 'DIV|BUTTON'", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    expect(result.chosen!.signature).toMatch(/^DIV\|A/)
  })

  it("chip-bar candidate (role=tablist) is absent or strictly lower-scored than the grid", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const chosen = result.chosen!
    const nav = result.candidates.find(
      (c) => c.container.getAttribute("role") === "tablist"
    )
    expect(nav === undefined || nav.score < chosen.score).toBe(true)
  })

  it("every chosen record has an <img> element (watch cards, not chips)", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const allHaveImg = result.chosen!.records.every(
      (r) => r.querySelector("img") !== null
    )
    expect(allHaveImg).toBe(true)
  })

  it("candidates[0] is the grid (grid sorts first by score)", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    expect(result.candidates[0].container.className).toBe("grid")
  })

  it("buildTable(chosen.records) column keys include title, price, image", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("image")
  })

  it("every grid row has a non-empty price matching /₹[\\d,]+/ and a non-empty image", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    for (const row of table.rows) {
      expect(row["price"] ?? "").toMatch(/₹[\d,]+/)
      expect(row["image"] ?? "").toBeTruthy()
    }
  })
})

// ---------------------------------------------------------------------------
// DEFECT-1 generic: tablist-vs-content fixture
// ---------------------------------------------------------------------------

describe("detectRecords — tablist-vs-content fixture (generic DEFECT-1)", () => {
  it("chosen is the content card list (container.className === 'results'), NOT the tablist", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.container.className).toBe("results")
    expect(result.chosen!.records.length).toBe(6)
  })

  it("tablist candidate is absent or strictly lower-scored than content", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    const chosen = result.chosen!
    const tab = result.candidates.find(
      (c) => c.container.getAttribute("role") === "tablist"
    )
    expect(tab === undefined || tab.score < chosen.score).toBe(true)
  })

  it("chosen signature starts with 'DIV|A' (card), not 'DIV|BUTTON'", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    expect(result.chosen!.signature).toMatch(/^DIV\|A/)
  })

  it("buildTable(chosen.records) column keys include title, price, and rating", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
    expect(keys).toContain("rating")
  })
})

// ---------------------------------------------------------------------------
// DEFECT-1 breadcrumb: breadcrumb-and-list fixture
// ---------------------------------------------------------------------------

describe("detectRecords — breadcrumb-and-list fixture (breadcrumb demotion)", () => {
  it("chosen is the real listing (container.className === 'listing', 5 records)", () => {
    const doc = loadFixture("breadcrumb-and-list")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.container.className).toBe("listing")
    expect(result.chosen!.records.length).toBe(5)
  })

  it("breadcrumb candidate is absent or strictly lower-scored than chosen", () => {
    const doc = loadFixture("breadcrumb-and-list")
    const result = detectRecords(doc.body)
    const chosen = result.chosen!
    const bc = result.candidates.find((c) =>
      c.container.className.includes("breadcrumb")
    )
    expect(bc === undefined || bc.score < chosen.score).toBe(true)
  })

  it("chosen first record is a book card containing 'Pragmatic', not a crumb", () => {
    const doc = loadFixture("breadcrumb-and-list")
    const result = detectRecords(doc.body)
    expect(result.chosen!.records[0].textContent).toContain("Pragmatic")
  })

  it("buildTable(chosen.records) includes title and a description column", () => {
    const doc = loadFixture("breadcrumb-and-list")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    // description should appear as a p.desc.* structural column
    const hasDesc = keys.some((k) => k.startsWith("p.desc"))
    expect(hasDesc).toBe(true)
  })
})

describe("detectRecords — minimal inline DOM", () => {
  it("returns chosen=null when no group meets MIN_RECORDS", () => {
    const doc = new DOMParser().parseFromString(
      "<ul><li>A</li><li>B</li></ul>",
      "text/html"
    )
    // MIN_RECORDS=3, only 2 siblings
    const result = detectRecords(doc.body)
    expect(result.chosen).toBeNull()
  })

  it("returns candidates sorted by score descending", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <ul>
          <li><span>Item 1</span><a href="/a">Link</a></li>
          <li><span>Item 2</span><a href="/b">Link</a></li>
          <li><span>Item 3</span><a href="/c">Link</a></li>
          <li><span>Item 4</span><a href="/d">Link</a></li>
        </ul>
        <ul>
          <li>X</li>
          <li>Y</li>
          <li>Z</li>
        </ul>
      </div>`,
      "text/html"
    )
    const result = detectRecords(doc.body)
    expect(result.candidates.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < result.candidates.length; i++) {
      expect(result.candidates[i - 1].score).toBeGreaterThanOrEqual(
        result.candidates[i].score
      )
    }
  })
})

// ---------------------------------------------------------------------------
// LABEL ASSERTIONS: enriched summary field visibility
// ---------------------------------------------------------------------------

describe("label enrichment — amazon-deals fixture", () => {
  it("grid candidate summary exposes fields including title, price, image", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const grid = result.candidates.find((c) => c.container.className === "grid")!
    expect(grid).toBeDefined()
    const summary = enrichSummary(grid)
    expect(summary.fields).toContain("title")
    expect(summary.fields).toContain("price")
    expect(summary.fields).toContain("image")
  })

  it("grid candidate contentSample matches a watch brand", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const grid = result.candidates.find((c) => c.container.className === "grid")!
    const summary = enrichSummary(grid)
    expect(summary.contentSample).toMatch(/Seiko|Casio|Titan|Fossil|Timex|Sonata|Fastrack|Daniel|boAt|Noise/)
  })

  it("nav chip-bar candidate summary has single-field (title only)", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const nav = result.candidates.find(
      (c) => c.container.getAttribute("role") === "tablist"
    )
    if (!nav) return // nav may be filtered out by scoring — that's fine
    const summary = enrichSummary(nav)
    // Nav has at most 1 inferred column (title/text) — no price/image
    expect(summary.fields).not.toContain("price")
    expect(summary.fields).not.toContain("image")
  })

  it("grid has >= 3 fields while nav has 1 — user-distinguishable", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const grid = result.candidates.find((c) => c.container.className === "grid")!
    const nav = result.candidates.find(
      (c) => c.container.getAttribute("role") === "tablist"
    )
    const gridSummary = enrichSummary(grid)
    expect(gridSummary.fields.length).toBeGreaterThanOrEqual(3)
    if (nav) {
      const navSummary = enrichSummary(nav)
      expect(navSummary.fields.length).toBeLessThan(gridSummary.fields.length)
    }
  })

  it("score field is a number on the candidate", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const grid = result.candidates.find((c) => c.container.className === "grid")!
    expect(typeof grid.score).toBe("number")
  })

  it("recordCount in summary equals records.length", () => {
    const doc = loadFixture("amazon-deals")
    const result = detectRecords(doc.body)
    const grid = result.candidates.find((c) => c.container.className === "grid")!
    const summary = enrichSummary(grid)
    expect(summary.recordCount).toBe(10)
  })
})

describe("label enrichment — tablist-vs-content fixture", () => {
  it("content candidate summary has title, price and rating fields", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    const content = result.candidates.find((c) => c.container.className === "results")!
    const summary = enrichSummary(content)
    expect(summary.fields).toContain("title")
    expect(summary.fields).toContain("price")
    expect(summary.fields).toContain("rating")
  })

  it("content candidate contentSample contains a product title", () => {
    const doc = loadFixture("tablist-vs-content")
    const result = detectRecords(doc.body)
    const content = result.candidates.find((c) => c.container.className === "results")!
    const summary = enrichSummary(content)
    expect(summary.contentSample).toMatch(/Aurora|Lumen|Vertex|Nimbus|Cobalt|Solace/)
  })
})

// ---------------------------------------------------------------------------
// DETECTION-ROBUSTNESS: row-chunked-grid fixture
// Tests that cross-row-wrapper merging collapses two .row wrappers into 10 cards
// ---------------------------------------------------------------------------

describe("detectRecords — row-chunked-grid fixture", () => {
  it("detects all 10 product cards across both row-wrappers", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(10)
  })

  it("chosen signature starts with DIV|A (card core), not the inner deal-panel", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen!.signature).toMatch(/^DIV\|A/)
  })

  it("every chosen record has a link (<a> descendant)", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const allHaveLink = result.chosen!.records.every(
      (r) => r.querySelector("a") !== null
    )
    expect(allHaveLink).toBe(true)
  })

  it("chosen container is the .deals-grid (not a .row wrapper)", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen!.container.className).toBe("deals-grid")
  })

  it("buildTable(chosen.records) columns include title and image", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("image")
  })

  it("first record title does NOT match /Mega Deal Days/ (card title, not badge)", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    expect(table.rows[0]?.["title"] ?? "").not.toMatch(/Mega Deal Days/)
  })

  it("inner deal-panel candidate is absent or scores lower than the outer card cluster", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const chosen = result.chosen!
    // The .deal divs would form an inner-panel candidate; it should be suppressed or ranked lower
    const dealPanel = result.candidates.find(
      (c) => c.container.className === "deal" || c.signature.startsWith("DIV|SPAN")
    )
    expect(dealPanel === undefined || dealPanel.score < chosen.score).toBe(true)
  })
})
