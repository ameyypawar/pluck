// @vitest-environment happy-dom
/**
 * Unit tests for HarvestAccumulator and fingerprint.
 *
 * All DOM operations use synthetic elements created via DOMParser / document,
 * so happy-dom's partial MutationObserver support is not needed here.
 */

import { describe, expect, it } from "vitest"

import { HARVEST_CONFIG } from "~src/constants/config"
import { HarvestAccumulator, fingerprint } from "./accumulator"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCard(html: string): Element {
  const doc = new DOMParser().parseFromString(
    `<div class="card">${html}</div>`,
    "text/html"
  )
  return doc.body.firstElementChild!
}

function makeCardWithAsin(asin: string, title: string): Element {
  return makeCard(
    `<div data-asin="${asin}"><a href="/dp/${asin}"><img src="/i/${asin}.jpg"><span class="t">${title}</span></a><span class="price">₹999</span></div>`
  ).querySelector("[data-asin]")!
}

function makeCardTextOnly(title: string): Element {
  return makeCard(`<span class="t">${title}</span>`)
}

// ---------------------------------------------------------------------------
// fingerprint()
// ---------------------------------------------------------------------------

describe("fingerprint", () => {
  it("returns stable data-* id when attribute is present", () => {
    const el = makeCardWithAsin("W001", "Seiko Watch")
    const fp = fingerprint(el)
    expect(fp).toBe("data-asin:W001")
  })

  it("two different element instances with same data-asin produce the same fingerprint", () => {
    const el1 = makeCardWithAsin("W001", "Seiko Watch")
    const el2 = makeCardWithAsin("W001", "Seiko Watch")
    expect(el1).not.toBe(el2) // different instances
    expect(fingerprint(el1)).toBe(fingerprint(el2))
  })

  it("falls back to normalised text when no stable data-* attr is present", () => {
    const el = makeCardTextOnly("Hello World Product")
    const fp = fingerprint(el)
    expect(fp).toBe("hello world product")
  })

  it("normalises whitespace noise — extra spaces/newlines produce same fingerprint", () => {
    const el1 = makeCardTextOnly("Hello   World\nProduct")
    const el2 = makeCardTextOnly("Hello World Product")
    expect(fingerprint(el1)).toBe(fingerprint(el2))
  })

  it("normalises to lowercase", () => {
    const el1 = makeCardTextOnly("Hello World")
    const el2 = makeCardTextOnly("hello world")
    expect(fingerprint(el1)).toBe(fingerprint(el2))
  })

  it("slices to FINGERPRINT_LEN (120) chars for text fallback", () => {
    const longText = "a".repeat(200)
    const el = makeCardTextOnly(longText)
    const fp = fingerprint(el)
    expect(fp.length).toBeLessThanOrEqual(120)
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — idempotency on same element
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — same element idempotency", () => {
  it("add() twice with the same element yields size === 1", () => {
    const acc = new HarvestAccumulator()
    const el = makeCardWithAsin("W001", "Seiko Watch")
    acc.add(el)
    acc.add(el)
    expect(acc.size).toBe(1)
  })

  it("accumulate() called twice with same array yields size === 1", () => {
    const acc = new HarvestAccumulator()
    const el = makeCardWithAsin("W001", "Seiko Watch")
    acc.accumulate([el])
    acc.accumulate([el])
    expect(acc.size).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — unmount+remount idempotency
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — unmount + remount idempotency", () => {
  it("remounted element (new instance, same data-asin, same text) is NOT double-counted", () => {
    const acc = new HarvestAccumulator()
    // Real remount: same record re-rendered as a new DOM node — same asin AND same text.
    const el1 = makeCardWithAsin("W001", "Seiko Watch")
    const el2 = makeCardWithAsin("W001", "Seiko Watch")
    expect(el1).not.toBe(el2) // different DOM nodes

    acc.add(el1)
    acc.add(el2) // same data-asin + same text → same fingerprint → no-op
    expect(acc.size).toBe(1)
  })

  it("remounted element (new instance, same text) is NOT double-counted", () => {
    const acc = new HarvestAccumulator()
    const el1 = makeCardTextOnly("The Pragmatic Programmer book")
    const el2 = makeCardTextOnly("The Pragmatic Programmer book")
    expect(el1).not.toBe(el2)

    acc.add(el1)
    acc.add(el2)
    expect(acc.size).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — count after partial re-harvest
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — accumulate 10 then re-harvest 5 yields 10", () => {
  it("final size stays 10 after re-accumulating W001-W005", () => {
    const acc = new HarvestAccumulator()

    // Initial harvest: all 10 cards
    const all10 = Array.from({ length: 10 }, (_, i) =>
      makeCardWithAsin(`W${String(i + 1).padStart(3, "0")}`, `Watch ${i + 1}`)
    )
    acc.accumulate(all10)
    expect(acc.size).toBe(10)

    // Scroll-up remount: re-harvest first 5
    const first5 = all10.slice(0, 5)
    acc.accumulate(first5)
    expect(acc.size).toBe(10) // unchanged — dedupe is working
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — extract-while-mounted
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — extract while mounted", () => {
  it("rows survive after detaching elements from DOM — extracted at insertion time", () => {
    // Build a parent element and attach cards to it
    const parent = document.createElement("div")
    document.body.appendChild(parent)

    const cards: Element[] = []
    for (let i = 1; i <= 10; i++) {
      const card = document.createElement("div")
      card.setAttribute("data-asin", `W${String(i).padStart(3, "0")}`)
      const anchor = document.createElement("a")
      anchor.href = `/dp/W${i}`
      const img = document.createElement("img")
      img.src = `/i/w${i}.jpg`
      const title = document.createElement("span")
      title.className = "t"
      title.textContent = `Watch Brand ${i} Analog Display Stainless Steel`
      const price = document.createElement("span")
      price.className = "price"
      price.textContent = `₹${i * 100}`
      anchor.appendChild(img)
      anchor.appendChild(title)
      card.appendChild(anchor)
      card.appendChild(price)
      parent.appendChild(card)
      cards.push(card)
    }

    const acc = new HarvestAccumulator()
    acc.accumulate(cards)
    expect(acc.size).toBe(10)

    // Detach all cards (simulate scroll-up unmount)
    for (const card of cards) {
      parent.removeChild(card)
    }
    document.body.removeChild(parent)

    // Rows must still be present and have price/url fields
    const table = acc.toTable()
    expect(table.rows.length).toBe(10)
    // Every row must have a price extracted while mounted
    for (const row of table.rows) {
      const hasPrice = (row["price"] ?? "").length > 0
      expect(hasPrice).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — determinism / monotonic count
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — determinism and monotonic count", () => {
  it("size never decreases: accumulate 10, remove 6 from DOM, accumulate again → still 10", () => {
    const parent = document.createElement("div")
    document.body.appendChild(parent)

    const cards: Element[] = []
    for (let i = 1; i <= 10; i++) {
      const card = document.createElement("div")
      card.setAttribute("data-asin", `W${String(i).padStart(3, "0")}`)
      card.textContent = `Watch ${i}`
      parent.appendChild(card)
      cards.push(card)
    }

    const acc = new HarvestAccumulator()
    acc.accumulate(cards)
    expect(acc.size).toBe(10)

    // Remove 6 from DOM (scroll-up unmount simulation)
    for (const card of cards.slice(0, 6)) {
      parent.removeChild(card)
    }

    // Re-accumulate only mounted 4
    acc.accumulate(Array.from(parent.children))
    expect(acc.size).toBe(10) // monotonic — does not drop to 4

    document.body.removeChild(parent)
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — countNewSince
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — countNewSince", () => {
  it("returns 0 when nothing new was added", () => {
    const acc = new HarvestAccumulator()
    const el = makeCardWithAsin("W001", "Seiko")
    acc.add(el)
    const prev = acc.size
    acc.add(el) // no-op
    expect(acc.countNewSince(prev)).toBe(0)
  })

  it("returns correct count when new records added", () => {
    const acc = new HarvestAccumulator()
    acc.add(makeCardWithAsin("W001", "Seiko"))
    const prev = acc.size // 1
    acc.add(makeCardWithAsin("W002", "Casio"))
    acc.add(makeCardWithAsin("W003", "Titan"))
    expect(acc.countNewSince(prev)).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// FIX 1 pin-tests: STABLE_ID_ATTRS must not contain positional attrs;
// collision guard must keep distinct records alive.
// ---------------------------------------------------------------------------

describe("FIX 1: STABLE_ID_ATTRS — no positional/index attributes", () => {
  const BANNED = ["data-index", "data-idx", "data-position", "data-row", "data-col", "data-i", "data-n", "data-key"]

  it("STABLE_ID_ATTRS contains no positional/index attributes", () => {
    for (const banned of BANNED) {
      expect(HARVEST_CONFIG.STABLE_ID_ATTRS).not.toContain(banned)
    }
  })

  it("data-asin is in STABLE_ID_ATTRS (unambiguous record-id)", () => {
    expect(HARVEST_CONFIG.STABLE_ID_ATTRS).toContain("data-asin")
  })
})

describe("FIX 1: fingerprint — collision guard", () => {
  function makeWithDataIndex(index: string, text: string): Element {
    const el = document.createElement("div")
    el.setAttribute("data-index", index)
    el.textContent = text
    return el
  }

  it("same data-index='0' but DIFFERENT text → both survive (size===2)", () => {
    // data-index is not in STABLE_ID_ATTRS, so fingerprint falls back to text
    const acc = new HarvestAccumulator()
    const el1 = makeWithDataIndex("0", "Seiko Automatic Watch")
    const el2 = makeWithDataIndex("0", "Casio Digital Watch")
    acc.add(el1)
    acc.add(el2)
    expect(acc.size).toBe(2)
  })

  it("same data-asin AND same text → dedupes to 1", () => {
    const acc = new HarvestAccumulator()
    const el1 = makeCardWithAsin("W001", "Seiko Watch")
    const el2 = makeCardWithAsin("W001", "Seiko Watch")
    acc.add(el1)
    acc.add(el2)
    expect(acc.size).toBe(1)
  })

  it("unmount+remount with same data-asin → still 1", () => {
    const acc = new HarvestAccumulator()
    const el1 = makeCardWithAsin("W001", "Seiko Watch")
    acc.add(el1)
    // Simulate remount: new element instance, same asin, same text
    const el2 = makeCardWithAsin("W001", "Seiko Watch")
    acc.add(el2)
    expect(acc.size).toBe(1)
  })

  it("collision guard: same data-id but different text falls back to text fingerprint, keeping both records", () => {
    // Simulate a mislabeled 'stable' attr that actually has the same value for two different records
    const idMap = new Map<string, string>()
    const el1 = document.createElement("div")
    el1.setAttribute("data-id", "slot-0")
    el1.textContent = "Product Alpha"
    const el2 = document.createElement("div")
    el2.setAttribute("data-id", "slot-0")
    el2.textContent = "Product Beta"

    const fp1 = fingerprint(el1, ["data-id"], idMap)
    const fp2 = fingerprint(el2, ["data-id"], idMap)

    // fp1 uses the id-attr key since it's the first seen
    expect(fp1).toBe("data-id:slot-0")
    // fp2 detects collision (same key, different text) → falls back to text
    expect(fp2).not.toBe("data-id:slot-0")
    expect(fp1).not.toBe(fp2) // distinct fingerprints → both survive
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — image upgrade (placeholder → real URL)
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — image upgrade on repeat add", () => {
  function makeCardWithDataSrc(asin: string, title: string, imgSrc: string): Element {
    const el = document.createElement("div")
    el.setAttribute("data-asin", asin)
    const a = document.createElement("a")
    a.href = `/dp/${asin}`
    const img = document.createElement("img")
    img.setAttribute("src", imgSrc)
    const span = document.createElement("span")
    span.textContent = title
    a.appendChild(img)
    a.appendChild(span)
    el.appendChild(a)
    return el
  }

  it("upgrades image from placeholder to real URL on repeat add with same fingerprint", () => {
    const acc = new HarvestAccumulator()

    // First add: img has only a data: placeholder
    const el1 = makeCardWithDataSrc(
      "W100",
      "Seiko Classic Watch Steel",
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="
    )
    acc.add(el1)
    const tableAfterFirst = acc.toTable()
    // image should be absent or empty after first add with placeholder
    expect(tableAfterFirst.rows[0]?.["image"] ?? "").toBe("")

    // Second add: same data-asin (same fingerprint), but img now has a real src
    const el2 = makeCardWithDataSrc(
      "W100",
      "Seiko Classic Watch Steel",
      "https://cdn.example.com/products/W100.jpg"
    )
    acc.add(el2) // same fingerprint → image upgrade path
    const tableAfterUpgrade = acc.toTable()
    expect(tableAfterUpgrade.rows[0]?.["image"]).toBe("https://cdn.example.com/products/W100.jpg")

    // size is still 1 — no new record was added
    expect(acc.size).toBe(1)
  })

  it("does NOT overwrite a real image URL with another real URL", () => {
    const acc = new HarvestAccumulator()

    const el1 = makeCardWithDataSrc(
      "W200",
      "Casio Pro Trek Mountain Watch",
      "https://cdn.example.com/products/W200_a.jpg"
    )
    acc.add(el1)

    const el2 = makeCardWithDataSrc(
      "W200",
      "Casio Pro Trek Mountain Watch",
      "https://cdn.example.com/products/W200_b.jpg"
    )
    acc.add(el2) // same fingerprint; stored image is already real → no upgrade

    const table = acc.toTable()
    // Should keep the FIRST real image (no overwrite)
    expect(table.rows[0]?.["image"]).toBe("https://cdn.example.com/products/W200_a.jpg")
  })

  it("non-image fields are immutable after first add (monotonic dedupe)", () => {
    const acc = new HarvestAccumulator()

    // Use a stable data-asin so both elements share the same fingerprint.
    // The title text is IDENTICAL between el1 and el2 so the collision guard
    // does not fall back to text-fingerprint — both map to "data-asin:W300".
    const TITLE = "Original Title For Product Three Hundred"

    const el1 = document.createElement("div")
    el1.setAttribute("data-asin", "W300")
    const t1 = document.createElement("span")
    t1.textContent = TITLE
    const img1 = document.createElement("img")
    img1.setAttribute("src", "data:image/gif;base64,R0lGODlh")
    el1.appendChild(t1)
    el1.appendChild(img1)
    acc.add(el1)

    // Same fingerprint (same data-asin + same text), real image now settled
    const el2 = document.createElement("div")
    el2.setAttribute("data-asin", "W300")
    const t2 = document.createElement("span")
    t2.textContent = TITLE // must be same text to keep fingerprint == "data-asin:W300"
    const img2 = document.createElement("img")
    img2.setAttribute("src", "https://cdn.example.com/products/W300.jpg")
    el2.appendChild(t2)
    el2.appendChild(img2)
    acc.add(el2)

    const table = acc.toTable()
    // Image upgraded
    expect(table.rows[0]?.["image"]).toBe("https://cdn.example.com/products/W300.jpg")
    // Title unchanged (original preserved — same string here, but immutability holds)
    expect(
      Object.values(table.rows[0] ?? {}).some((v) => v === TITLE)
    ).toBe(true)
    // size still 1
    expect(acc.size).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// HarvestAccumulator — toTable shape
// ---------------------------------------------------------------------------

describe("HarvestAccumulator — toTable", () => {
  it("returns ExtractionTable with columns and rows", () => {
    const acc = new HarvestAccumulator()
    const parent = document.createElement("div")
    for (let i = 1; i <= 3; i++) {
      const card = document.createElement("div")
      card.setAttribute("data-asin", `W00${i}`)
      const a = document.createElement("a")
      a.href = `/dp/W00${i}`
      const t = document.createElement("span")
      t.textContent = `Watch Brand ${i} Analog Steel Strap Model ${i}`
      const p = document.createElement("span")
      p.textContent = `₹${i * 500}`
      a.appendChild(t)
      card.appendChild(a)
      card.appendChild(p)
      parent.appendChild(card)
      acc.add(card)
    }
    const table = acc.toTable()
    expect(table.columns.length).toBeGreaterThan(0)
    expect(table.rows.length).toBe(3)
    const keys = table.columns.map((c) => c.key)
    expect(keys).toContain("title")
    expect(keys).toContain("price")
  })
})
