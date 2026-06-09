// @vitest-environment happy-dom
/**
 * Unit tests for each pure signal function in score-signals.ts.
 *
 * All signals tested via tag/role/class/text/currency DOM attributes — no
 * getComputedStyle / layout — so they run correctly in happy-dom.
 */

import { describe, expect, it } from "vitest"

import {
  avgDescendantLogSize,
  avgLinkDensity,
  compositeScore,
  dataBearingReward,
  fieldRichness,
  hasBackgroundImage,
  logCount,
  maybeCarouselDemotion,
  navDemotionFactor,
  shortLabelFactor,
  structuralSimilarity
} from "./score-signals"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEl(html: string): Element {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html")
  return doc.body.firstElementChild!
}

function makeNavChip(label: string): Element {
  return makeEl(`<div role="tab"><button>${label}</button></div>`)
}

function makeProductCard(
  title = "Some Long Product Title For Testing Purposes Here",
  price = "₹999"
): Element {
  return makeEl(
    `<div><a href="/p/1"><img src="/i.jpg"><span class="t">${title}</span></a><span class="pr">${price}</span></div>`
  )
}

function makeChipContainer(labels: string[]): { container: Element; records: Element[] } {
  const doc = new DOMParser().parseFromString(
    `<div role="tablist">${labels
      .map((l) => `<div class="chip" role="tab"><button>${l}</button></div>`)
      .join("")}</div>`,
    "text/html"
  )
  const container = doc.body.firstElementChild!
  const records = Array.from(container.children) as Element[]
  return { container, records }
}

function makeProductGrid(count = 5): { container: Element; records: Element[] } {
  const items = Array.from({ length: count }, (_, i) =>
    `<div class="card"><a href="/p/${i}"><img src="/i/${i}.jpg"><span class="t">Watch Brand ${i} Analog Steel Strap Model</span></a><span class="pr">₹${(i + 1) * 500}</span><span class="rt">${(4 + Math.random()).toFixed(1)} out of 5 stars</span></div>`
  ).join("")
  const doc = new DOMParser().parseFromString(
    `<div class="grid">${items}</div>`,
    "text/html"
  )
  const container = doc.body.firstElementChild!
  const records = Array.from(container.children) as Element[]
  return { container, records }
}

// ---------------------------------------------------------------------------
// avgLinkDensity
// ---------------------------------------------------------------------------

describe("avgLinkDensity", () => {
  it("returns ~1.0 for chip records (all text is inside buttons)", () => {
    const records = ["Browse more", "Trending", "Mobiles"].map(makeNavChip)
    const ld = avgLinkDensity(records)
    expect(ld).toBeGreaterThan(0.9)
  })

  it("returns 0 for empty records array", () => {
    expect(avgLinkDensity([])).toBe(0)
  })

  it("returns less than chip-bar density for product cards with price/badge outside anchor", () => {
    // Product cards where price span is OUTSIDE the anchor → lower density than chips
    const chipRecords = ["Home", "Electronics", "Fashion"].map(makeNavChip)
    const cardRecords = Array.from({ length: 5 }, () => makeProductCard())
    const chipDensity = avgLinkDensity(chipRecords)
    const cardDensity = avgLinkDensity(cardRecords)
    // Chips are all-button = ~1.0; cards have price outside anchor, so lower
    expect(chipDensity).toBeGreaterThan(cardDensity)
  })
})

// ---------------------------------------------------------------------------
// fieldRichness
// ---------------------------------------------------------------------------

describe("fieldRichness", () => {
  it("returns ~0.2 for chip records (text only, no image/price/rating)", () => {
    const records = ["Home", "Electronics", "Fashion"].map((l) =>
      makeEl(`<div><button>${l}</button></div>`)
    )
    const rich = fieldRichness(records)
    // Only secondary-text or long-text might fire; richness should be low
    expect(rich).toBeLessThan(0.5)
  })

  it("returns >= 0.6 for product cards with image + price + title", () => {
    const records = Array.from({ length: 5 }, () => makeProductCard())
    const rich = fieldRichness(records)
    expect(rich).toBeGreaterThanOrEqual(0.6)
  })

  it("returns > 0.8 for cards with image + price + long title + rating", () => {
    const records = Array.from({ length: 5 }, () =>
      makeEl(
        `<div><a href="/p/1"><img src="/i.jpg"><span>Full Product Name That Is Long Enough</span></a><span>₹999</span><span>4.5 out of 5 stars</span></div>`
      )
    )
    const rich = fieldRichness(records)
    expect(rich).toBeGreaterThan(0.8)
  })

  it("returns 0 for empty records array", () => {
    expect(fieldRichness([])).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// navDemotionFactor
// ---------------------------------------------------------------------------

describe("navDemotionFactor", () => {
  it("returns factor 0 for a <nav> container", () => {
    const doc = new DOMParser().parseFromString("<nav><ul></ul></nav>", "text/html")
    const nav = doc.querySelector("nav")!
    const { factor } = navDemotionFactor(nav)
    expect(factor).toBe(0)
  })

  it("returns factor 0 for a <footer> container", () => {
    const doc = new DOMParser().parseFromString("<footer><ul></ul></footer>", "text/html")
    const footer = doc.querySelector("footer")!
    const { factor } = navDemotionFactor(footer)
    expect(factor).toBe(0)
  })

  it("returns NAV_HARD_FACTOR for role=tablist", () => {
    const doc = new DOMParser().parseFromString(
      '<div role="tablist"><div></div></div>',
      "text/html"
    )
    const el = doc.querySelector('[role="tablist"]')!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBeLessThan(0.1)
    expect(factor).toBeGreaterThan(0)
  })

  it("returns NAV_HARD_FACTOR for role=navigation", () => {
    const doc = new DOMParser().parseFromString(
      '<div role="navigation"><ul></ul></div>',
      "text/html"
    )
    const el = doc.querySelector('[role="navigation"]')!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBeLessThan(0.1)
  })

  it("returns NAV_HARD_FACTOR when container has descendant [role=tab] children", () => {
    const doc = new DOMParser().parseFromString(
      '<div class="seg"><div role="tab">A</div><div role="tab">B</div></div>',
      "text/html"
    )
    const el = doc.querySelector(".seg")!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBeLessThan(0.1)
  })

  it("returns NAV_SOFT_FACTOR for class containing 'breadcrumb' token", () => {
    const doc = new DOMParser().parseFromString(
      '<ol class="breadcrumb"><li></li></ol>',
      "text/html"
    )
    const el = doc.querySelector(".breadcrumb")!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBeLessThanOrEqual(0.15)
  })

  it("returns NAV_SOFT_FACTOR for class 'nav-menu' (token boundary match)", () => {
    const doc = new DOMParser().parseFromString(
      '<ul class="nav-menu"><li></li></ul>',
      "text/html"
    )
    const el = doc.querySelector(".nav-menu")!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBeLessThanOrEqual(0.15)
  })

  it("does NOT match 'navy' class as a nav token (no token boundary)", () => {
    const doc = new DOMParser().parseFromString(
      '<ul class="navy-theme"><li></li></ul>',
      "text/html"
    )
    const el = doc.querySelector(".navy-theme")!
    const { factor } = navDemotionFactor(el)
    // 'navy' does not match the /(^|[-_ ])(nav)([-_ ]|$)/i pattern
    expect(factor).toBe(1)
  })

  it("returns factor=1 for a plain product grid div", () => {
    const doc = new DOMParser().parseFromString(
      '<div class="grid"><div></div></div>',
      "text/html"
    )
    const el = doc.querySelector(".grid")!
    const { factor } = navDemotionFactor(el)
    expect(factor).toBe(1)
  })

  it("detects nav role in 3-ancestor hop", () => {
    const doc = new DOMParser().parseFromString(
      '<div role="navigation"><div><div><ul class="items"><li></li></ul></div></div></div>',
      "text/html"
    )
    const el = doc.querySelector(".items")!
    const { factor } = navDemotionFactor(el)
    // Ancestor has role=navigation — hard demotion
    expect(factor).toBeLessThan(0.1)
  })
})

// ---------------------------------------------------------------------------
// shortLabelFactor
// ---------------------------------------------------------------------------

describe("shortLabelFactor", () => {
  it("returns 0.15 when median label length < 20 chars (chip labels)", () => {
    const records = ["Home", "Electronics", "Fashion", "Beauty", "Books"].map(
      (l) => makeEl(`<div><button>${l}</button></div>`)
    )
    expect(shortLabelFactor(records)).toBe(0.15)
  })

  it("returns 1 when median label length >= 20 chars (product titles)", () => {
    const records = Array.from({ length: 5 }, () =>
      makeEl(
        "<div><span>Seiko Men's Watch Analog Stainless Steel 50mm</span><span>₹999</span></div>"
      )
    )
    expect(shortLabelFactor(records)).toBe(1)
  })

  it("returns 1 for empty array", () => {
    expect(shortLabelFactor([])).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// logCount
// ---------------------------------------------------------------------------

describe("logCount", () => {
  it("returns Math.log(n+1)", () => {
    expect(logCount(0)).toBeCloseTo(Math.log(1))
    expect(logCount(9)).toBeCloseTo(Math.log(10))
    expect(logCount(27)).toBeCloseTo(Math.log(28))
  })

  it("log(28+1) / log(10+1) ratio is < 2 (chips don't linearly dominate cards)", () => {
    const chipsScore = logCount(28)
    const cardsScore = logCount(10)
    expect(chipsScore / cardsScore).toBeLessThan(2)
  })
})

// ---------------------------------------------------------------------------
// avgDescendantLogSize
// ---------------------------------------------------------------------------

describe("avgDescendantLogSize", () => {
  it("returns 0 for empty array", () => {
    expect(avgDescendantLogSize([])).toBe(0)
  })

  it("is larger for product cards (many descendants) than for chips (few)", () => {
    const chips = ["Home", "Books", "Fashion"].map(makeNavChip)
    const cards = Array.from({ length: 3 }, () => makeProductCard())

    const chipLog = avgDescendantLogSize(chips)
    const cardLog = avgDescendantLogSize(cards)
    expect(cardLog).toBeGreaterThan(chipLog)
  })
})

// ---------------------------------------------------------------------------
// structuralSimilarity
// ---------------------------------------------------------------------------

describe("structuralSimilarity", () => {
  it("returns 1 for uniform records (same child count)", () => {
    const records = Array.from({ length: 5 }, () =>
      makeEl("<div><span>A</span><span>B</span></div>")
    )
    expect(structuralSimilarity(records)).toBe(1)
  })

  it("returns < 1 for records with varying child counts", () => {
    // Create elements with 0, 2, 5 children directly to avoid makeEl wrapper
    const doc = new DOMParser().parseFromString(
      `<ul>
        <li></li>
        <li><span>A</span><span>B</span></li>
        <li><span>A</span><span>B</span><span>C</span><span>D</span><span>E</span></li>
       </ul>`,
      "text/html"
    )
    const ul = doc.querySelector("ul")!
    const records = Array.from(ul.querySelectorAll("li")) as Element[]
    // child counts: 0, 2, 5 → high variance → similarity < 1
    expect(structuralSimilarity(records)).toBeLessThan(1)
    expect(records[0].children.length).toBe(0)
    expect(records[1].children.length).toBe(2)
    expect(records[2].children.length).toBe(5)
  })

  it("returns 0 for empty array", () => {
    expect(structuralSimilarity([])).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// maybeCarouselDemotion
// ---------------------------------------------------------------------------

describe("maybeCarouselDemotion", () => {
  it("returns 1 in happy-dom (getComputedStyle lacks layout, no overflow-x: scroll)", () => {
    const doc = new DOMParser().parseFromString("<div class='a-carousel'><ul></ul></div>", "text/html")
    const el = doc.querySelector(".a-carousel")!
    // In happy-dom getComputedStyle is defined but won't return scroll
    const result = maybeCarouselDemotion(el)
    expect(result).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// compositeScore — chip-bar vs product grid
// ---------------------------------------------------------------------------

describe("compositeScore", () => {
  it("product grid scores higher than chip/tablist bar", () => {
    const { container: navContainer, records: navRecords } = makeChipContainer(
      ["Browse more", "Trending", "Mobiles", "Electronics", "Home",
       "Kitchen", "Fashion", "Beauty", "Toys", "Sports",
       "Grocery", "Books", "Watches", "Shoes", "Bags",
       "Garden", "Automotive", "Pet Supplies", "Office", "Music",
       "Health", "Baby", "Jewellery", "Luggage", "Appliances",
       "Coupons", "Lightning Deals", "Customer's most loved"]
    )

    const { container: gridContainer, records: gridRecords } = makeProductGrid(10)

    const navScore = compositeScore(navContainer, navRecords)
    const gridScore = compositeScore(gridContainer, gridRecords)

    expect(gridScore).toBeGreaterThan(navScore)
  })

  it("6-card content list scores higher than 12-item role=tablist", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <div role="tablist" class="seg">
          <div class="seg-item" role="tab"><button>All</button></div>
          <div class="seg-item" role="tab"><button>Popular</button></div>
          <div class="seg-item" role="tab"><button>Newest</button></div>
          <div class="seg-item" role="tab"><button>Top Rated</button></div>
          <div class="seg-item" role="tab"><button>On Sale</button></div>
          <div class="seg-item" role="tab"><button>Featured</button></div>
          <div class="seg-item" role="tab"><button>Bestsellers</button></div>
          <div class="seg-item" role="tab"><button>Editor Pick</button></div>
          <div class="seg-item" role="tab"><button>Trending</button></div>
          <div class="seg-item" role="tab"><button>Recommended</button></div>
          <div class="seg-item" role="tab"><button>Clearance</button></div>
          <div class="seg-item" role="tab"><button>New Arrivals</button></div>
        </div>
        <div class="results">
          <div class="item"><a href="/p/1"><img src="/a.jpg"><span class="ttl">Aurora Wireless Noise Cancelling Headphones Studio Pro</span></a><span class="pr">$129</span><span class="rt">4.6 out of 5 stars</span></div>
          <div class="item"><a href="/p/2"><img src="/b.jpg"><span class="ttl">Lumen Bluetooth Speaker Waterproof 24-Hour Battery</span></a><span class="pr">$59</span><span class="rt">4.4 out of 5 stars</span></div>
          <div class="item"><a href="/p/3"><img src="/c.jpg"><span class="ttl">Vertex Mechanical Keyboard Hot-Swappable RGB Backlit</span></a><span class="pr">$89</span><span class="rt">4.8 out of 5 stars</span></div>
          <div class="item"><a href="/p/4"><img src="/d.jpg"><span class="ttl">Nimbus Ergonomic Wireless Mouse Silent 8-Button</span></a><span class="pr">$39</span><span class="rt">4.3 out of 5 stars</span></div>
          <div class="item"><a href="/p/5"><img src="/e.jpg"><span class="ttl">Cobalt 4K Webcam Auto-Focus Dual Microphone Mount</span></a><span class="pr">$74</span><span class="rt">4.5 out of 5 stars</span></div>
          <div class="item"><a href="/p/6"><img src="/f.jpg"><span class="ttl">Solace White Noise Machine 30 Soothing Sounds Timer</span></a><span class="pr">$28</span><span class="rt">4.7 out of 5 stars</span></div>
        </div>
      </div>`,
      "text/html"
    )
    const tablistContainer = doc.querySelector('[role="tablist"]')!
    const tablistRecords = Array.from(tablistContainer.children) as Element[]
    const resultsContainer = doc.querySelector(".results")!
    const resultsRecords = Array.from(resultsContainer.children) as Element[]

    const tabScore = compositeScore(tablistContainer, tablistRecords)
    const contentScore = compositeScore(resultsContainer, resultsRecords)

    expect(contentScore).toBeGreaterThan(tabScore)
  })

  it("breadcrumb (class=breadcrumb, link-dense short items) scores below book list", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <ol class="breadcrumb">
          <li class="crumb"><a href="/">Home</a><span>/</span></li>
          <li class="crumb"><a href="/c1">Electronics</a><span>/</span></li>
          <li class="crumb"><a href="/c2">Audio</a><span>/</span></li>
          <li class="crumb"><a href="/c3">Headphones</a><span>/</span></li>
          <li class="crumb"><a href="/c4">Over-Ear</a><span>/</span></li>
          <li class="crumb"><a href="/c5">Wireless</a><span>/</span></li>
          <li class="crumb"><a href="/c6">Noise</a><span>/</span></li>
          <li class="crumb"><a href="/c7">Studio</a><span>/</span></li>
        </ol>
        <ul class="listing">
          <li class="row"><a href="/a/1"><h3>The Pragmatic Programmer Journey to Mastery</h3></a><p class="desc">Classic guide to software craftsmanship engineering.</p><span class="meta">Paperback</span></li>
          <li class="row"><a href="/a/2"><h3>Designing Data-Intensive Applications Kleppmann</h3></a><p class="desc">Big ideas behind reliable scalable maintainable systems.</p><span class="meta">Hardcover</span></li>
          <li class="row"><a href="/a/3"><h3>Clean Architecture Craftsman Guide Software Structure</h3></a><p class="desc">Principles component design boundaries long-lived systems.</p><span class="meta">Paperback</span></li>
          <li class="row"><a href="/a/4"><h3>Accelerate Science Lean Software DevOps Building</h3></a><p class="desc">Research-backed metrics distinguish high-performing teams.</p><span class="meta">Paperback</span></li>
          <li class="row"><a href="/a/5"><h3>Staff Engineer Leadership Beyond Management Track</h3></a><p class="desc">Navigating senior individual contributor career path.</p><span class="meta">Paperback</span></li>
        </ul>
      </div>`,
      "text/html"
    )
    const bcContainer = doc.querySelector(".breadcrumb")!
    const bcRecords = Array.from(bcContainer.children) as Element[]
    const listContainer = doc.querySelector(".listing")!
    const listRecords = Array.from(listContainer.children) as Element[]

    const bcScore = compositeScore(bcContainer, bcRecords)
    const listScore = compositeScore(listContainer, listRecords)

    expect(listScore).toBeGreaterThan(bcScore)
  })

  it("amazon-carousel (class=a-carousel, no nav role) is not collapsed to near-zero", () => {
    // The carousel container has class "a-carousel" but no nav role — it should
    // NOT be hard-demoted. Its rich product cards (image+price+rating) must
    // produce a score well above 0.
    const doc = new DOMParser().parseFromString(
      `<ul class="a-carousel" role="list">
        <li><a href="/p/1"><img src="/i.jpg"><span>AuraWave Watch Big Title Here</span></a><span>₹999</span><span>4.5 out of 5 stars</span></li>
        <li><a href="/p/2"><img src="/i.jpg"><span>Casio Classic Watch Long Name</span></a><span>₹1495</span><span>4.4 out of 5 stars</span></li>
        <li><a href="/p/3"><img src="/i.jpg"><span>Titan Neo Watch Blue Dial</span></a><span>₹2795</span><span>4.3 out of 5 stars</span></li>
        <li><a href="/p/4"><img src="/i.jpg"><span>Fossil Machine Chronograph</span></a><span>₹6995</span><span>4.1 out of 5 stars</span></li>
        <li><a href="/p/5"><img src="/i.jpg"><span>Timex Expedition Scout Analog</span></a><span>₹2395</span><span>4.2 out of 5 stars</span></li>
      </ul>`,
      "text/html"
    )
    const container = doc.querySelector(".a-carousel")!
    const records = Array.from(container.children) as Element[]
    const score = compositeScore(container, records)
    // Must be well above 0 — not falsely collapsed by nav-demotion
    expect(score).toBeGreaterThan(0.1)
  })
})

// ---------------------------------------------------------------------------
// hasBackgroundImage
// ---------------------------------------------------------------------------

describe("hasBackgroundImage", () => {
  it("returns true for element with inline background-image style", () => {
    const doc = new DOMParser().parseFromString(
      '<div style="background-image:url(/img/foo.jpg)"></div>',
      "text/html"
    )
    const el = doc.querySelector("div")!
    expect(hasBackgroundImage(el)).toBe(true)
  })

  it("returns false for element with no background-image", () => {
    const doc = new DOMParser().parseFromString(
      "<span>text</span>",
      "text/html"
    )
    const el = doc.querySelector("span")!
    expect(hasBackgroundImage(el)).toBe(false)
  })

  it("returns false for element with inline style but no background-image property", () => {
    const doc = new DOMParser().parseFromString(
      '<div style="color: red; display: block;"></div>',
      "text/html"
    )
    const el = doc.querySelector("div")!
    expect(hasBackgroundImage(el)).toBe(false)
  })

  it("does not throw in happy-dom when getComputedStyle is available but returns partial data", () => {
    const doc = new DOMParser().parseFromString(
      '<div class="thumb"></div>',
      "text/html"
    )
    const el = doc.querySelector("div")!
    // Must not throw — getComputedStyle may return partial/empty in happy-dom
    expect(() => hasBackgroundImage(el)).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// dataBearingReward
// ---------------------------------------------------------------------------

describe("dataBearingReward", () => {
  it("returns 1 for records that all have <img> elements", () => {
    const records = Array.from({ length: 5 }, () =>
      makeEl('<div><a href="/p/1"><img src="/i.jpg"><span>Title</span></a></div>')
    )
    expect(dataBearingReward(records)).toBe(1)
  })

  it("returns 1 for records that all have <a> links", () => {
    const records = Array.from({ length: 5 }, () =>
      makeEl('<div><a href="/item/1"><span>Title</span></a><span>₹999</span></div>')
    )
    expect(dataBearingReward(records)).toBe(1)
  })

  it("returns >= DATA_BEARING_MIN (0.6) and never 0 for pure text-only records", () => {
    const records = [
      makeEl("<div><span>Item One</span></div>"),
      makeEl("<div><span>Item Two</span></div>"),
      makeEl("<div><span>Item Three</span></div>")
    ]
    const factor = dataBearingReward(records)
    expect(factor).toBeGreaterThanOrEqual(0.6)
    expect(factor).toBeGreaterThan(0)
  })

  it("returns 1 for empty records array", () => {
    expect(dataBearingReward([])).toBe(1)
  })

  it("inner price-panel composite < equivalent card-cluster composite", () => {
    // Inner deal-panel: SPAN children only, no img, no link
    const panelDoc = new DOMParser().parseFromString(
      `<div class="grid">
        <div class="deal"><span class="badge">30% off</span><span class="price">₹999</span><span class="mrp">₹1,499</span></div>
        <div class="deal"><span class="badge">30% off</span><span class="price">₹1,299</span><span class="mrp">₹1,849</span></div>
        <div class="deal"><span class="badge">30% off</span><span class="price">₹2,499</span><span class="mrp">₹3,570</span></div>
        <div class="deal"><span class="badge">30% off</span><span class="price">₹3,799</span><span class="mrp">₹5,427</span></div>
        <div class="deal"><span class="badge">30% off</span><span class="price">₹899</span><span class="mrp">₹1,284</span></div>
      </div>`,
      "text/html"
    )
    const panelContainer = panelDoc.querySelector(".grid")!
    const panelRecords = Array.from(panelContainer.children) as Element[]

    // Outer card-cluster: each card has <a> with <img>
    const cardDoc = new DOMParser().parseFromString(
      `<div class="grid">
        <div class="card"><a href="/i/1"><img src="/i/1.jpg"><span>Widget Alpha Pro 500 Brushed Steel</span></a><span>₹999</span></div>
        <div class="card"><a href="/i/2"><img src="/i/2.jpg"><span>Gadget Beta Series X Titanium Frame</span></a><span>₹1,299</span></div>
        <div class="card"><a href="/i/3"><img src="/i/3.jpg"><span>Device Gamma Ultra Slim Carbon Edition</span></a><span>₹2,499</span></div>
        <div class="card"><a href="/i/4"><img src="/i/4.jpg"><span>Tool Delta Compact Heavy Duty Bundle</span></a><span>₹899</span></div>
        <div class="card"><a href="/i/5"><img src="/i/5.jpg"><span>Orb Epsilon Wireless Dock Magnetic</span></a><span>₹4,199</span></div>
      </div>`,
      "text/html"
    )
    const cardContainer = cardDoc.querySelector(".grid")!
    const cardRecords = Array.from(cardContainer.children) as Element[]

    const panelScore = compositeScore(panelContainer, panelRecords)
    const cardScore = compositeScore(cardContainer, cardRecords)

    expect(cardScore).toBeGreaterThan(panelScore)
  })
})
