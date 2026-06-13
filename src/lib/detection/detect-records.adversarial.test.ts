// @vitest-environment happy-dom
/**
 * LOCKED adversarial regression suite for record detection.
 *
 * These tests define the CONTRACT a detection fix must satisfy. They are the
 * immutable spec: each case asserts CORRECT behaviour on a realistic
 * Amazon-style grid, so the suite is RED against the current (buggy) code and
 * only goes GREEN once detection is fixed properly.
 *
 * They deliberately exercise the REAL failure conditions that the existing
 * uniform-card tests hide:
 *
 *   A. Variable-child cards fragment because grouping keys on EXACT child-tag
 *      signature — the minority variants get dropped (orphaned realistic
 *      fixture `row-chunked-grid.html`, currently returns 8 of 10).
 *   B. Same fragmentation, swept across grid sizes via a synthetic
 *      variable-child grid.
 *   C. Two unrelated same-signature grids cross-merge under a shared ancestor
 *      (and the merge descends into the inner <a>, producing a bogus blob).
 *   D. The ad prefilter's sub-token matching ("promo"/"sponsored"/"ad") deletes
 *      real products and real fields.
 *   E. Rule-(a) over-descent: a record holding >=3 identically-wrapped sub
 *      elements (a thumbnail/swatch strip) gets descended INTO the sub-elements.
 *
 * NOTE: assertions are intentionally multi-pronged (count AND record identity
 * AND "wrong unit not chosen") so the contract cannot be satisfied by narrowing
 * a threshold or by selecting a structurally-wrong candidate that happens to
 * have the right cardinality.
 */
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
import { buildTable } from "~src/lib/extraction/infer-columns"

import { detectRecords } from "./detect-records"

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** True when `el` is a product-card-shaped record: a DIV wrapping an <a>. */
function isCardRecord(el: Element): boolean {
  return el.tagName === "DIV" && el.querySelector("a") !== null
}

/** Count how many of `records` contain a descendant matching `selector`. */
function countWith(records: Element[], selector: string): number {
  return records.filter((r) => r.querySelector(selector) !== null).length
}

/** A record DIV is a *card* (not the inner <a> and not the price/deal panel). */
function recordsAreCards(records: Element[]): boolean {
  return records.every(isCardRecord)
}

// ===========================================================================
// CASE A — orphaned realistic fixture re-attached
//
// `row-chunked-grid.html` is a 2-row × 5-card deals grid with PER-CARD-VARYING
// optional children (colour-swatch span, coupon span, shop span, or none) plus
// one card that uses a CSS background-image div instead of an <img>. It is
// currently UNREFERENCED by any test. The exact-signature global pass fragments
// the 10 cards by child-tag signature and the chosen group keeps only 8.
// ===========================================================================

describe("ADVERSARIAL A — row-chunked-grid fixture (variable-child fragmentation)", () => {
  it("chosen captures ALL 10 deal cards (currently 8)", () => {
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(10)
  })

  it("chosen records are the CARDS — each has an <a>; >=9 also have an <img>", () => {
    // Faithfulness note: card "Orb Epsilon" renders its thumbnail as a
    // background-image <div>, not an <img> — a genuine Amazon pattern. So a
    // correct grouping yields 10 cards, of which exactly 9 carry an <img>.
    // We assert ALL 10 carry an <a> (the product link) and >=9 carry an <img>.
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const records = result.chosen!.records
    expect(recordsAreCards(records)).toBe(true)
    expect(countWith(records, "a")).toBe(10)
    expect(countWith(records, "img")).toBeGreaterThanOrEqual(9)
    // Every card carries a product title span (so it's a card, not a fragment).
    expect(countWith(records, "span.title")).toBe(10)
  })

  it("buildTable title column is 10 real product names, NONE a deal badge", () => {
    // Bite both ways: (1) the FIRST title is the product, not the badge; and
    // (2) ALL 10 cards contribute a non-badge title — a fragmenting grouping
    // that keeps only 8 cannot satisfy the count, and a grouping that picks the
    // .deal panel as the record would surface the badge as the title.
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const titleCol = table.columns.find((c) => c.key === "title")
    expect(titleCol).toBeDefined()

    const titles = table.rows.map((r) => r["title"] ?? "")
    const realTitles = titles.filter((t) => t.length > 0)
    // All 10 cards yield a title (drops here mean a fragmented grouping).
    expect(realTitles.length).toBe(10)
    // No title is a deal badge ("…% off Mega Deal Days").
    for (const t of titles) {
      expect(t).not.toMatch(/Mega Deal Days/)
      expect(t).not.toMatch(/% off/)
    }
    // Positive anchor: the first card's real product name.
    expect(titles[0]).toContain("Widget Alpha")
  })

  it("every card's price is captured (10 rows carry a ₹ price)", () => {
    // If grouping drops cards, table rows drop with them. All 10 cards have a
    // ₹ price; a correct grouping surfaces 10 priced rows.
    const doc = loadFixture("row-chunked-grid")
    const result = detectRecords(doc.body)
    const table = buildTable(result.chosen!.records)
    const priced = table.rows.filter((r) => /₹[\d,]+/.test(r["price"] ?? ""))
    expect(priced.length).toBe(10)
  })
})

// ===========================================================================
// CASE B — variable-child grid sweep
//
// buildVariableGrid builds a happy-dom grid of rows*cols product cards where
// each card has a PER-CARD-VARYING optional child (cycled by card index), plus
// a constant <a><img/><span.title/> and a data-poor <div.deal> inner panel.
// A correct detector unifies ALL cards regardless of the optional child; the
// current exact-signature pass fragments and keeps only the majority variant.
// ===========================================================================

/**
 * Builds one product card with index-driven variable optional children.
 *
 * Constant per card:
 *   <a><img/><span class="title">Real Product Name i …</span></a>
 *   <div class="deal"><span>30% off</span><span>₹P</span><span>₹M</span></div>
 *
 * Variable (cycled by i % 4):
 *   0 → (none)
 *   1 → <span class="sw">+N colours</span>
 *   2 → <span class="coupon">Save X</span>
 *   3 → <span class="shop">Shop X</span>
 */
function buildVariableCard(i: number): HTMLElement {
  const card = document.createElement("div")
  card.className = "card"

  const a = document.createElement("a")
  a.href = `/item/${1000 + i}`
  const img = document.createElement("img")
  img.src = `/i/p${i}.jpg`
  img.alt = `Product ${i}`
  const title = document.createElement("span")
  title.className = "title"
  title.textContent = `Real Product Name ${i} Extended Edition Brushed Steel`
  a.appendChild(img)
  a.appendChild(title)
  card.appendChild(a)

  // Data-poor inner panel: DIV|SPAN — must never be chosen as the record.
  const deal = document.createElement("div")
  deal.className = "deal"
  const off = document.createElement("span")
  off.textContent = "30% off"
  const price = document.createElement("span")
  price.textContent = `₹${1000 + i * 50}`
  const mrp = document.createElement("span")
  mrp.textContent = `₹${2000 + i * 50}`
  deal.appendChild(off)
  deal.appendChild(price)
  deal.appendChild(mrp)
  card.appendChild(deal)

  switch (i % 4) {
    case 1: {
      const sw = document.createElement("span")
      sw.className = "sw"
      sw.textContent = `+${2 + (i % 5)} colours/patterns`
      card.appendChild(sw)
      break
    }
    case 2: {
      const coupon = document.createElement("span")
      coupon.className = "coupon"
      coupon.textContent = `Save ${5 + (i % 10)}% with coupon`
      card.appendChild(coupon)
      break
    }
    case 3: {
      const shop = document.createElement("span")
      shop.className = "shop"
      shop.textContent = `Shop Product ${i} deals`
      card.appendChild(shop)
      break
    }
    default:
      // i % 4 === 0 → no optional child
      break
  }

  return card
}

/**
 * Builds a grid of rows*cols variable-child cards.
 *
 * nesting "row" (default): a <div class="grid"> whose direct children are
 * <div class="row"> wrappers of `cols` cards each. nesting "flat": all cards
 * are direct children of the grid.
 */
function buildVariableGrid(opts: {
  rows: number
  cols?: number
  nesting?: "row" | "flat"
}): Element {
  const { rows, cols = 5, nesting = "row" } = opts
  const grid = document.createElement("div")
  grid.className = "grid"

  let i = 0
  if (nesting === "flat") {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) grid.appendChild(buildVariableCard(i++))
    }
  } else {
    for (let r = 0; r < rows; r++) {
      const row = document.createElement("div")
      row.className = "row"
      for (let c = 0; c < cols; c++) row.appendChild(buildVariableCard(i++))
      grid.appendChild(row)
    }
  }

  // Attach to a body so prefilter/closest() ancestor walks behave realistically.
  const body = document.createElement("body")
  body.appendChild(grid)
  return grid
}

const SWEEP_N = [2, 3, 4, 5, 6, 8] as const
const SWEEP_COLS = 5

describe.each(SWEEP_N.map((n) => ({ n })))(
  "ADVERSARIAL B — variable-child grid sweep N=$n (nesting=row)",
  ({ n }) => {
    const expected = n * SWEEP_COLS

    it(`chosen captures ALL ${expected} cards despite per-card variable children`, () => {
      const grid = buildVariableGrid({ rows: n, cols: SWEEP_COLS, nesting: "row" })
      const result = detectRecords(grid)
      expect(result.chosen).not.toBeNull()
      expect(result.chosen!.records.length).toBe(expected)
    })

    it("chosen records are the CARDS (each has <a>+<img>+title), not a fragment subset, not the panels", () => {
      const grid = buildVariableGrid({ rows: n, cols: SWEEP_COLS, nesting: "row" })
      const result = detectRecords(grid)
      const records = result.chosen!.records
      // Cards, not the inner <a> (anchor-descent) and not the .deal panel.
      expect(recordsAreCards(records)).toBe(true)
      expect(countWith(records, "img")).toBe(expected)
      expect(countWith(records, "a")).toBe(expected)
      expect(countWith(records, "span.title")).toBe(expected)
      // The chosen signature must be card-level, never the data-poor panel.
      expect(result.chosen!.signature).not.toMatch(/^DIV\|SPAN$/)
      // And must not be the bare inner anchor (A|IMG,SPAN) cross-descent blob.
      expect(result.chosen!.signature.startsWith("A|")).toBe(false)
    })

    it("the i%4===0 (no-optional-child) variant is NOT dropped", () => {
      // The fragmentation bug specifically loses the minority exact-signature
      // variant. Card index 0,4,8,… have NO optional child; they must survive.
      const grid = buildVariableGrid({ rows: n, cols: SWEEP_COLS, nesting: "row" })
      const result = detectRecords(grid)
      const titles = result.chosen!.records
        .map((r) => r.querySelector("span.title")?.textContent ?? "")
        .join(" | ")
      // Card 0 has no optional child — its title must be present.
      expect(titles).toContain("Real Product Name 0 ")
    })
  }
)

// ===========================================================================
// CASE C — two unrelated grids must NOT cross-merge
//
// Two separate grids of the SAME card structure (5 cards each) under two
// <section>s of one <main> (and a variant directly under <body>). The global
// LCA pass must not merge them into one 10-record blob, and must not "fix" the
// merge by descending into the shared inner <a> (A|IMG,SPAN) either.
// ===========================================================================

function buildUniformCard(prefix: string, i: number): HTMLElement {
  const card = document.createElement("div")
  card.className = "card"
  const a = document.createElement("a")
  a.href = `/${prefix}/${i}`
  const img = document.createElement("img")
  img.src = `/${prefix}/img${i}.jpg`
  const title = document.createElement("span")
  title.className = "title"
  title.textContent = `${prefix} Product ${i} Long Enough Title For Detection`
  a.appendChild(img)
  a.appendChild(title)
  card.appendChild(a)
  const price = document.createElement("span")
  price.className = "price"
  price.textContent = `₹${1000 + i}`
  card.appendChild(price)
  return card
}

function buildGrid5(prefix: string): HTMLElement {
  const grid = document.createElement("div")
  grid.className = "grid"
  for (let i = 0; i < 5; i++) grid.appendChild(buildUniformCard(prefix, i))
  return grid
}

describe("ADVERSARIAL C — two unrelated grids (no cross-merge)", () => {
  it("grids under two <section>s of one <main>: chosen is ONE grid (5), not a merged 10-blob", () => {
    const main = document.createElement("main")
    for (const name of ["alpha", "beta"]) {
      const section = document.createElement("section")
      section.appendChild(buildGrid5(name))
      main.appendChild(section)
    }
    const body = document.createElement("body")
    body.appendChild(main)

    const result = detectRecords(main)
    expect(result.chosen).not.toBeNull()
    // Exactly one grid's worth of cards.
    expect(result.chosen!.records.length).toBe(5)
    // Chosen must be card-level (DIV with <a>), not the cross-descended anchor.
    expect(recordsAreCards(result.chosen!.records)).toBe(true)

    // No candidate may be a 10-record card-level blob spanning both grids.
    const mergedCardBlob = result.candidates.find(
      (c) => c.records.length === 10 && recordsAreCards(c.records)
    )
    expect(mergedCardBlob).toBeUndefined()

    // The two grids must surface as DISTINCT 5-record card candidates.
    const distinctGrids = result.candidates.filter(
      (c) => c.records.length === 5 && recordsAreCards(c.records)
    )
    expect(distinctGrids.length).toBeGreaterThanOrEqual(2)
  })

  it("grids directly under <body>: chosen is ONE grid (5), not a merged 10-blob", () => {
    const body = document.createElement("body")
    body.appendChild(buildGrid5("gamma"))
    body.appendChild(buildGrid5("delta"))

    const result = detectRecords(body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
    expect(recordsAreCards(result.chosen!.records)).toBe(true)

    const mergedCardBlob = result.candidates.find(
      (c) => c.records.length === 10 && recordsAreCards(c.records)
    )
    expect(mergedCardBlob).toBeUndefined()

    const distinctGrids = result.candidates.filter(
      (c) => c.records.length === 5 && recordsAreCards(c.records)
    )
    expect(distinctGrids.length).toBeGreaterThanOrEqual(2)
  })
})

// ===========================================================================
// CASE D — products with ad sub-tokens in their class must be KEPT
//
// `promo-price`, `sponsored-products`, etc. are legit product classes that
// happen to contain an ad sub-token. The token prefilter must not delete the
// real field (price) or the whole grid.
// ===========================================================================

function buildPromoPriceGrid(): HTMLElement {
  const grid = document.createElement("div")
  grid.className = "grid"
  for (let i = 0; i < 6; i++) {
    const card = document.createElement("div")
    card.className = "card"
    const a = document.createElement("a")
    a.href = `/p/${i}`
    const img = document.createElement("img")
    img.src = `/p/img${i}.jpg`
    const title = document.createElement("span")
    title.className = "title"
    title.textContent = `Product ${i} Full Length Title For Detection Here`
    a.appendChild(img)
    a.appendChild(title)
    card.appendChild(a)
    // Legit product class that contains the ad sub-token "promo".
    const price = document.createElement("span")
    price.className = "promo-price"
    price.textContent = `₹${1000 + i}`
    card.appendChild(price)
    grid.appendChild(card)
  }
  return grid
}

describe("ADVERSARIAL D — promo/sponsored class products kept", () => {
  it("all 6 promo-price cards are detected (price not deleted by prefilter)", () => {
    const grid = buildPromoPriceGrid()
    const body = document.createElement("body")
    body.appendChild(grid)

    const result = detectRecords(grid)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(6)
    expect(recordsAreCards(result.chosen!.records)).toBe(true)
  })

  it("the price field is PRESENT in buildTable (promo-price not prefiltered away)", () => {
    const grid = buildPromoPriceGrid()
    const body = document.createElement("body")
    body.appendChild(grid)

    const result = detectRecords(grid)
    const table = buildTable(result.chosen!.records)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("price")
    // Every row actually carries a ₹ price value.
    const priced = table.rows.filter((r) => /₹[\d,]+/.test(r["price"] ?? ""))
    expect(priced.length).toBe(6)
  })

  it("grid wrapper class 'sponsored-products' does NOT nuke the whole grid", () => {
    const grid = document.createElement("div")
    grid.className = "sponsored-products"
    for (let i = 0; i < 6; i++) {
      const card = document.createElement("div")
      card.className = "card"
      const a = document.createElement("a")
      a.href = `/p/${i}`
      const img = document.createElement("img")
      img.src = `/p/img${i}.jpg`
      const title = document.createElement("span")
      title.className = "title"
      title.textContent = `Product ${i} Full Length Title For Detection Here`
      a.appendChild(img)
      a.appendChild(title)
      card.appendChild(a)
      const price = document.createElement("span")
      price.className = "price"
      price.textContent = `₹${1000 + i}`
      card.appendChild(price)
      grid.appendChild(card)
    }
    const body = document.createElement("body")
    body.appendChild(grid)

    const result = detectRecords(body)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(6)
    expect(recordsAreCards(result.chosen!.records)).toBe(true)
  })
})

// ===========================================================================
// CASE E — gallery/thumbnail strip must NOT be over-descended
//
// Each record is an <li> with a title link followed by a strip of 3
// identically-wrapped thumbnail tiles (<div class="tile"><img/><span/></div>)
// as DIRECT children — the layout that rule (a) triggers on. Rule (a) descends
// the 5 records into the 15 tiles; the contract is 5 records (the <li>s).
//
// Faithfulness note: real search-result rows and product cards frequently
// inline a strip of variant/thumbnail tiles as direct children alongside the
// title, which is exactly this shape.
// ===========================================================================

describe("ADVERSARIAL E — thumbnail strip not over-descended", () => {
  it("chosen is the 5 records (the <li>s), NOT the 15 tiles", () => {
    const ul = document.createElement("ul")
    for (let i = 0; i < 5; i++) {
      const li = document.createElement("li")
      const a = document.createElement("a")
      a.href = `/item/${i}`
      a.textContent = `Gallery Item ${i} With A Descriptive Title Here`
      li.appendChild(a)
      // 3 identically-wrapped tiles as DIRECT children of the record.
      for (let t = 0; t < 3; t++) {
        const tile = document.createElement("div")
        tile.className = "tile"
        const img = document.createElement("img")
        img.src = `/t/${i}-${t}.jpg`
        const cap = document.createElement("span")
        cap.textContent = `thumb ${t}`
        tile.appendChild(img)
        tile.appendChild(cap)
        li.appendChild(tile)
      }
      ul.appendChild(li)
    }

    const result = detectRecords(ul)
    expect(result.chosen).not.toBeNull()
    expect(result.chosen!.records.length).toBe(5)
    // Records are the LIs, not the tile DIVs.
    for (const rec of result.chosen!.records) {
      expect(rec.tagName).toBe("LI")
    }
    expect(result.chosen!.signature).toMatch(/^LI\|/)
    // The 15-tile group must NOT be the chosen candidate.
    expect(result.chosen!.records.length).not.toBe(15)
  })
})
