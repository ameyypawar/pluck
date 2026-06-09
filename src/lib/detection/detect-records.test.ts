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
// DETECTION-ROBUSTNESS: cross-level selection — parametrized buildGrid suite
//
// buildGrid builds a happy-dom tree that exercises the global leaf-level
// pipeline across multiple layouts (flat, row-chunked, row-col).
// Replaces the 2-row-pinned row-chunked-grid describe block.
// ---------------------------------------------------------------------------

/**
 * Builds a card element with structure: DIV > A(img+title-span) + DIV(panel).
 * coreSignature = "DIV|A,DIV" — consistent across all cards regardless of
 * nesting, so the global walk can always unify them.
 *
 * Panel = DIV > SPAN(badge) + SPAN(price) + SPAN(mrp).
 * Panel coreSignature = "DIV|SPAN" — the data-poor inner panel.
 *
 * Every card has <img> and <a> so dataBearingReward = 1.
 */
function buildCard(index: number, withPanel: boolean): HTMLElement {
  const card = document.createElement("div")
  card.className = "card-item"

  // Link + image + title (so buildTable extracts "title" and "image")
  const link = document.createElement("a")
  link.href = `/item/${index}`
  const img = document.createElement("img")
  img.src = `/i/p${index}.jpg`
  img.alt = `Product ${index}`
  const titleSpan = document.createElement("span")
  titleSpan.className = "title"
  titleSpan.textContent = `Product Title ${index} Long Enough Name For Detection`
  link.appendChild(img)
  link.appendChild(titleSpan)
  card.appendChild(link)

  // Data-poor inner panel (badge + price + MRP) — 3 SPANs → DIV|SPAN sig
  if (withPanel) {
    const panel = document.createElement("div")
    panel.className = "panel-inner"
    const badge = document.createElement("span")
    badge.className = "badge"
    badge.textContent = "Deal Badge"
    const price = document.createElement("span")
    price.className = "price"
    price.textContent = `₹${1000 + index * 99}`
    const mrp = document.createElement("span")
    mrp.className = "mrp"
    mrp.textContent = `₹${2000 + index * 99}`
    panel.appendChild(badge)
    panel.appendChild(price)
    panel.appendChild(mrp)
    card.appendChild(panel)
  }

  return card
}

/**
 * Builds a product grid DOM with configurable row count, column count and
 * nesting depth. Returns the root container element in a fresh happy-dom
 * document body so detectRecords() can run directly on it.
 *
 * nesting:
 *   "flat"    — container > card × (rows × cols)
 *   "row"     — container > row × rows > card × cols
 *   "row-col" — container > row × rows > col × cols > card
 */
function buildGrid(opts: {
  rows: number
  cols?: number
  nesting?: "flat" | "row" | "row-col"
  withPanel?: boolean
  sponsoredInRow?: boolean
}): Element {
  const {
    rows,
    cols = 5,
    nesting = "row",
    withPanel = true,
    sponsoredInRow = false
  } = opts

  const root = document.createElement("div")
  root.className = "grid-root"

  let cardIndex = 0

  if (nesting === "flat") {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const card = buildCard(cardIndex++, withPanel)
        // Add a sponsored/promo class to the first card of row 1 if requested
        // Note: sponsored cards are structurally identical and WILL be included
        // in the chosen records — ad detection via prefilter only catches
        // elements with the relevant class tokens, not structural look-alikes.
        if (sponsoredInRow && r === 0 && c === 0) {
          card.className += " sponsored promo"
        }
        root.appendChild(card)
      }
    }
  } else if (nesting === "row") {
    for (let r = 0; r < rows; r++) {
      const row = document.createElement("div")
      row.className = "grid-row"
      for (let c = 0; c < cols; c++) {
        const card = buildCard(cardIndex++, withPanel)
        if (sponsoredInRow && r === 0 && c === 0) {
          card.className += " sponsored promo"
        }
        row.appendChild(card)
      }
      root.appendChild(row)
    }
  } else {
    // "row-col": root > row > col > card
    for (let r = 0; r < rows; r++) {
      const row = document.createElement("div")
      row.className = "grid-row"
      for (let c = 0; c < cols; c++) {
        const col = document.createElement("div")
        col.className = "grid-col"
        const card = buildCard(cardIndex++, withPanel)
        if (sponsoredInRow && r === 0 && c === 0) {
          card.className += " sponsored promo"
        }
        col.appendChild(card)
        row.appendChild(col)
      }
      root.appendChild(row)
    }
  }

  return root
}

// ---------------------------------------------------------------------------
// N-row sweep: nesting=row, N ∈ {2,3,4,5,6,8}
// Verifies that the chosen candidate is always the card-level group (N*cols
// records, signature matching /^DIV\|A/), not a row sig or panel sig.
// N=6 and N=8 specifically kill the pre-refactored brittleness.
// ---------------------------------------------------------------------------

const SWEEP_ROWS = [2, 3, 4, 5, 6, 8] as const
const COLS = 5

describe.each(SWEEP_ROWS.map((n) => ({ n })))(
  "detectRecords — row-chunked grid N=$n rows (nesting=row)",
  ({ n }) => {
    it(`chosen has ${COLS} × N=${n} = ${n * COLS} card records`, () => {
      const root = buildGrid({ rows: n, cols: COLS, nesting: "row" })
      const result = detectRecords(root)
      expect(result.chosen).not.toBeNull()
      expect(result.chosen!.records.length).toBe(n * COLS)
    })

    it("chosen signature matches /^DIV\\|A/ (card-level, not row or panel)", () => {
      const root = buildGrid({ rows: n, cols: COLS, nesting: "row" })
      const result = detectRecords(root)
      expect(result.chosen!.signature).toMatch(/^DIV\|A/)
      expect(result.chosen!.signature).not.toMatch(/^DIV\|DIV/)
      expect(result.chosen!.signature).not.toMatch(/^DIV\|SPAN/)
    })

    it("every chosen record has an <img> and an <a>", () => {
      const root = buildGrid({ rows: n, cols: COLS, nesting: "row" })
      const result = detectRecords(root)
      for (const rec of result.chosen!.records) {
        expect(rec.querySelector("img")).not.toBeNull()
        expect(rec.querySelector("a")).not.toBeNull()
      }
    })

    it("inner panel is absent from chosen or scores lower", () => {
      const root = buildGrid({ rows: n, cols: COLS, nesting: "row" })
      const result = detectRecords(root)
      const chosen = result.chosen!
      const panel = result.candidates.find(
        (c) => c.signature.startsWith("DIV|SPAN")
      )
      expect(panel === undefined || panel.score < chosen.score).toBe(true)
    })
  }
)

// ---------------------------------------------------------------------------
// Nesting variant sweep at N=4 rows: flat / row / row-col all → 20 card records
// ---------------------------------------------------------------------------

describe.each(
  (["flat", "row", "row-col"] as const).map((nesting) => ({ nesting }))
)(
  "detectRecords — nesting=$nesting at N=4 rows",
  ({ nesting }) => {
    it(`nesting=${nesting}: chosen has 20 card records (4×5)`, () => {
      const root = buildGrid({ rows: 4, cols: 5, nesting })
      const result = detectRecords(root)
      expect(result.chosen).not.toBeNull()
      expect(result.chosen!.records.length).toBe(20)
    })

    it(`nesting=${nesting}: chosen signature matches /^DIV\\|A/ (card sig)`, () => {
      const root = buildGrid({ rows: 4, cols: 5, nesting })
      const result = detectRecords(root)
      expect(result.chosen!.signature).toMatch(/^DIV\|A/)
      expect(result.chosen!.signature).not.toMatch(/^DIV\|DIV/)
      expect(result.chosen!.signature).not.toMatch(/^DIV\|SPAN/)
    })
  }
)

// ---------------------------------------------------------------------------
// Inner panel invariant: panel never chosen; cards have img/a; title ≠ badge
// ---------------------------------------------------------------------------

describe("detectRecords — inner panel suppression", () => {
  it("panel (DIV|SPAN sig) is never the chosen candidate", () => {
    // Use N=4 row layout which exercises inner panels
    const root = buildGrid({ rows: 4, cols: 5, nesting: "row", withPanel: true })
    const result = detectRecords(root)
    expect(result.chosen!.signature).not.toMatch(/^DIV\|SPAN/)
  })

  it("every chosen record contains <img> and <a>", () => {
    const root = buildGrid({ rows: 4, cols: 5, nesting: "row", withPanel: true })
    const result = detectRecords(root)
    for (const rec of result.chosen!.records) {
      expect(rec.querySelector("img")).not.toBeNull()
      expect(rec.querySelector("a")).not.toBeNull()
    }
  })

  it("title text from buildTable does NOT match panel badge text", () => {
    const root = buildGrid({ rows: 2, cols: 5, nesting: "row", withPanel: true })
    const result = detectRecords(root)
    const table = buildTable(result.chosen!.records)
    const firstTitle = table.rows[0]?.["title"] ?? ""
    // Badge text is "Deal Badge" — title should NOT contain that
    expect(firstTitle).not.toMatch(/Deal Badge/)
    // Title should contain "Product Title" (our card title text)
    expect(firstTitle).toMatch(/Product/)
  })
})

// ---------------------------------------------------------------------------
// Sponsored card interleaved: structural limitation acknowledged
//
// A card with a sponsored/promo class IS caught by the token-based prefilter
// (AD_TOKENS includes "sponsored" and "promo"). The prefilter removes the card
// from the candidate pool. The detection system STILL selects the card-level
// candidate (correct signature), just with count = N*cols - 1.
//
// This is a known structural limitation: the prefilter's token-matching is
// conservative and catches individual records marked "sponsored"/"promo".
// A future refinement could distinguish ad-container tokens from ad-record tokens.
// ---------------------------------------------------------------------------

describe("detectRecords — sponsored card interleaved (known structural limitation)", () => {
  it("card-level candidate still chosen even with one sponsored card prefiltered", () => {
    // Note: The card with class "sponsored promo" is removed by the prefilter
    // (AD_TOKENS includes both "sponsored" and "promo"). The remaining N*cols-1
    // cards are still chosen at the correct card level.
    const root = buildGrid({ rows: 4, cols: 5, nesting: "row", sponsoredInRow: true })
    const result = detectRecords(root)
    expect(result.chosen).not.toBeNull()
    // Card-level signature still chosen (not row or panel)
    expect(result.chosen!.signature).toMatch(/^DIV\|A/)
    expect(result.chosen!.signature).not.toMatch(/^DIV\|DIV/)
    // Count is N*cols - 1 = 19 (one sponsored card filtered by prefilter)
    expect(result.chosen!.records.length).toBe(19)
  })
})

// ---------------------------------------------------------------------------
// Hardening: LCA-sanity edge — two same-sig clusters in distinct subtrees
// ---------------------------------------------------------------------------

describe("detectRecords — LCA-sanity: two isolated same-sig clusters", () => {
  it("per-section local candidates exist alongside any cross-section global candidate", () => {
    // Two independent sections each containing cards with identical coreSignature.
    // The per-parent walk creates section-local candidates (4 and 5 cards).
    // The global walk may create a cross-section candidate (9 cards, LCA=root).
    // Either the local or global candidate may be chosen — what matters is that:
    //   1. The result is non-null and has a valid structure
    //   2. Per-section local candidates (4 or 5 records) are still present
    const root = document.createElement("div")

    // Section A: 4 cards
    const sectionA = document.createElement("section")
    for (let i = 0; i < 4; i++) {
      const card = document.createElement("div")
      const a = document.createElement("a"); a.href = `/a/${i}`
      const img = document.createElement("img"); img.src = `/a/img${i}.jpg`
      const span = document.createElement("span")
      span.textContent = `Item A${i} longer text for score`
      a.appendChild(img); a.appendChild(span); card.appendChild(a)
      const p = document.createElement("p")
      p.textContent = `Description for item A${i}`
      card.appendChild(p); sectionA.appendChild(card)
    }

    // Section B: 5 cards
    const sectionB = document.createElement("section")
    for (let i = 0; i < 5; i++) {
      const card = document.createElement("div")
      const a = document.createElement("a"); a.href = `/b/${i}`
      const img = document.createElement("img"); img.src = `/b/img${i}.jpg`
      const span = document.createElement("span")
      span.textContent = `Item B${i} longer text for score`
      a.appendChild(img); a.appendChild(span); card.appendChild(a)
      const p = document.createElement("p")
      p.textContent = `Description for item B${i}`
      card.appendChild(p); sectionB.appendChild(card)
    }

    root.appendChild(sectionA)
    root.appendChild(sectionB)

    const result = detectRecords(root)
    expect(result.chosen).not.toBeNull()
    // Result must have a valid record signature (not a leaf or empty)
    expect(result.chosen!.signature).toMatch(/^DIV\|/)
    // Section-local candidates (4 or 5) must be present in the candidate list
    const localCandidates = result.candidates.filter(
      (c) => c.records.length === 4 || c.records.length === 5
    )
    expect(localCandidates.length).toBeGreaterThanOrEqual(1)
  })
})

// ---------------------------------------------------------------------------
// Hardening: flat list not over-descended
// ---------------------------------------------------------------------------

describe("detectRecords — flat list not over-descended", () => {
  it("a plain flat UL list is chosen at LI level, not at sub-field level", () => {
    // A simple flat list: UL > LI × 6, each LI has H2 + P.
    // The pipeline must choose the LI-level candidate, not descend into
    // H2 or P sub-fields.
    const root = document.createElement("div")
    const ul = document.createElement("ul")
    for (let i = 0; i < 6; i++) {
      const li = document.createElement("li")
      const h = document.createElement("h2")
      h.textContent = `Item title ${i} with enough text for detection`
      const p = document.createElement("p")
      p.textContent = `Item description ${i} with enough text for detection pipeline`
      li.appendChild(h)
      li.appendChild(p)
      ul.appendChild(li)
    }
    root.appendChild(ul)

    const result = detectRecords(root)
    expect(result.chosen).not.toBeNull()

    // LI is the correct level — not H2, not P
    expect(result.chosen!.signature).toMatch(/^LI\|/)
    expect(result.chosen!.records.length).toBe(6)

    // No over-descent: each record is an LI, not an H2 or P
    for (const rec of result.chosen!.records) {
      expect(rec.tagName).toBe("LI")
    }
  })
})
