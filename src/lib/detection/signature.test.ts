// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import {
  childTagMultiset,
  childTagSignature,
  coreSignatureOf,
  groupSiblingsBySignature,
  groupSiblingsByTolerantSignature,
  tagSignature
} from "./signature"

describe("childTagSignature", () => {
  it("returns comma-joined child tag names in order", () => {
    const doc = new DOMParser().parseFromString(
      "<li><img /><span>text</span></li>",
      "text/html"
    )
    const li = doc.querySelector("li")!
    expect(childTagSignature(li)).toBe("IMG,SPAN")
  })

  it("returns empty string for elements with no children", () => {
    const doc = new DOMParser().parseFromString(
      "<span>text</span>",
      "text/html"
    )
    const span = doc.querySelector("span")!
    expect(childTagSignature(span)).toBe("")
  })

  it("handles multiple children of the same type", () => {
    const doc = new DOMParser().parseFromString(
      "<ul><li>a</li><li>b</li></ul>",
      "text/html"
    )
    const ul = doc.querySelector("ul")!
    expect(childTagSignature(ul)).toBe("LI,LI")
  })
})

describe("tagSignature", () => {
  it("returns tagName pipe-separated from child signature", () => {
    const doc = new DOMParser().parseFromString(
      "<li><img /><span>text</span></li>",
      "text/html"
    )
    const li = doc.querySelector("li")!
    expect(tagSignature(li)).toBe("LI|IMG,SPAN")
  })

  it("handles leaf elements", () => {
    const doc = new DOMParser().parseFromString("<span>x</span>", "text/html")
    const span = doc.querySelector("span")!
    expect(tagSignature(span)).toBe("SPAN|")
  })
})

describe("groupSiblingsBySignature", () => {
  it("groups siblings with the same tag signature together", () => {
    const doc = new DOMParser().parseFromString(
      `<ul>
        <li><img /><span>Item 1</span></li>
        <li><img /><span>Item 2</span></li>
        <li><img /><span>Item 3</span></li>
      </ul>`,
      "text/html"
    )
    const ul = doc.querySelector("ul")!
    const groups = groupSiblingsBySignature(ul)
    expect(groups.size).toBe(1)
    const [sig, members] = Array.from(groups.entries())[0]
    expect(sig).toBe("LI|IMG,SPAN")
    expect(members).toHaveLength(3)
  })

  it("excludes singletons from the result", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <header>Header</header>
        <p>First</p>
        <p>Second</p>
      </div>`,
      "text/html"
    )
    const div = doc.querySelector("div")!
    const groups = groupSiblingsBySignature(div)
    // header is a singleton; p,p should form one group
    expect(groups.has("HEADER|")).toBe(false)
    expect(groups.has("P|")).toBe(true)
    expect(groups.get("P|")).toHaveLength(2)
  })

  it("returns empty map when there are no repeating siblings", () => {
    const doc = new DOMParser().parseFromString(
      "<div><h1>Title</h1><p>Body</p></div>",
      "text/html"
    )
    const div = doc.querySelector("div")!
    const groups = groupSiblingsBySignature(div)
    expect(groups.size).toBe(0)
  })

  it("handles multiple distinct groups in the same parent", () => {
    const doc = new DOMParser().parseFromString(
      `<div>
        <a href="#">Link A</a>
        <a href="#">Link B</a>
        <span>Span 1</span>
        <span>Span 2</span>
        <span>Span 3</span>
      </div>`,
      "text/html"
    )
    const div = doc.querySelector("div")!
    const groups = groupSiblingsBySignature(div)
    expect(groups.size).toBe(2)
    expect(groups.get("A|")).toHaveLength(2)
    expect(groups.get("SPAN|")).toHaveLength(3)
  })
})

// ---------------------------------------------------------------------------
// coreSignatureOf — pin test: must equal the format used in detect-records.ts
// ---------------------------------------------------------------------------

describe("coreSignatureOf", () => {
  it("returns TAGNAME|sorted-deduped-children", () => {
    const doc = new DOMParser().parseFromString(
      "<div><span></span><a></a><span></span><img></div>",
      "text/html"
    )
    const div = doc.querySelector("div")!
    // children: SPAN, A, SPAN, IMG → deduplicated + sorted: A, IMG, SPAN
    expect(coreSignatureOf(div)).toBe("DIV|A,IMG,SPAN")
  })

  it("sorts children alphabetically (insertion-order independent)", () => {
    const doc1 = new DOMParser().parseFromString(
      "<li><img /><span>x</span><a href='#'>y</a></li>",
      "text/html"
    )
    const doc2 = new DOMParser().parseFromString(
      "<li><a href='#'>y</a><span>x</span><img /></li>",
      "text/html"
    )
    const li1 = doc1.querySelector("li")!
    const li2 = doc2.querySelector("li")!
    expect(coreSignatureOf(li1)).toBe(coreSignatureOf(li2))
    expect(coreSignatureOf(li1)).toBe("LI|A,IMG,SPAN")
  })

  it("deduplicates repeated child tags", () => {
    const doc = new DOMParser().parseFromString(
      "<ul><li>a</li><li>b</li><li>c</li></ul>",
      "text/html"
    )
    const ul = doc.querySelector("ul")!
    // Three LI children → Set{"LI"} → "UL|LI"
    expect(coreSignatureOf(ul)).toBe("UL|LI")
  })

  it("returns TAGNAME| for leaf elements (no children)", () => {
    const doc = new DOMParser().parseFromString("<span>text</span>", "text/html")
    const span = doc.querySelector("span")!
    expect(coreSignatureOf(span)).toBe("SPAN|")
  })

  it("matches the coreSig format used in detect-records global-pass (sortedJoin)", () => {
    // DIV with children A, IMG, DIV (in that order) — same as detect-records coreSig
    const doc = new DOMParser().parseFromString(
      "<div><a href='#'></a><img /><div class='price'></div></div>",
      "text/html"
    )
    const div = doc.querySelector("div")!
    // detect-records builds: `${tagName}|${Array.from(coreSet).sort().join(",")}`
    // coreSet is intersection of all member tagSets — for a single element it's just childTagMultiset
    // childTagMultiset = Set{"A","IMG","DIV"} → sorted → A,DIV,IMG
    expect(coreSignatureOf(div)).toBe("DIV|A,DIV,IMG")
  })
})

// ---------------------------------------------------------------------------
// childTagMultiset
// ---------------------------------------------------------------------------

describe("childTagMultiset", () => {
  it("returns a Set of unique child tag names", () => {
    const doc = new DOMParser().parseFromString(
      "<div><a href='#'><img /></a><span>text</span><span>more</span></div>",
      "text/html"
    )
    const div = doc.querySelector("div")!
    const multiset = childTagMultiset(div)
    expect(multiset.has("A")).toBe(true)
    expect(multiset.has("SPAN")).toBe(true)
    expect(multiset.size).toBe(2) // SPAN appears twice but Set de-duplicates
  })

  it("returns empty set for leaf element", () => {
    const doc = new DOMParser().parseFromString("<span>text</span>", "text/html")
    const span = doc.querySelector("span")!
    expect(childTagMultiset(span).size).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// groupSiblingsByTolerantSignature
// ---------------------------------------------------------------------------

describe("groupSiblingsByTolerantSignature", () => {
  it("clusters 5 variable-child cards into one core-keyed group", () => {
    // Cards differ only in optional children (sw, coupon, shop)
    const doc = new DOMParser().parseFromString(
      `<div class="row">
        <div class="card"><a href="/1"><img src="/i/1.jpg"><span class="t">Product Alpha Brushed Steel</span></a><div class="deal"><span class="badge">30% off</span><span class="price">₹1,299</span></div><span class="sw">+6 colours</span></div>
        <div class="card"><a href="/2"><img src="/i/2.jpg"><span class="t">Product Beta Titanium Frame</span></a><div class="deal"><span class="badge">30% off</span><span class="price">₹2,499</span></div><span class="coupon">Save 10%</span></div>
        <div class="card"><a href="/3"><img src="/i/3.jpg"><span class="t">Product Gamma Slim Edition</span></a><div class="deal"><span class="badge">30% off</span><span class="price">₹3,799</span></div></div>
        <div class="card"><a href="/4"><img src="/i/4.jpg"><span class="t">Product Delta Heavy Duty</span></a><div class="deal"><span class="badge">30% off</span><span class="price">₹899</span></div><span class="shop">Shop deals</span></div>
        <div class="card"><a href="/5"><img src="/i/5.jpg"><span class="t">Product Epsilon Wireless</span></a><div class="deal"><span class="badge">30% off</span><span class="price">₹4,199</span></div><span class="sw">+3 colours</span></div>
      </div>`,
      "text/html"
    )
    const row = doc.querySelector(".row")!
    const groups = groupSiblingsByTolerantSignature(row, { jaccardThreshold: 0.6 })

    // All 5 cards should cluster into one group
    expect(groups.size).toBe(1)
    const [sig, members] = Array.from(groups.entries())[0]
    expect(members).toHaveLength(5)
    // Core signature: DIV + core intersection of {A,DIV,...optional}
    // All cards have A and DIV as children, so core includes A and DIV
    expect(sig).toMatch(/^DIV\|/)
    expect(sig).toContain("A")
  })

  it("does NOT merge a DIV|BUTTON chip into a DIV|A,IMG,SPAN card cluster", () => {
    // Chip and card have Jaccard < 0.6 over their child-tag sets
    const doc = new DOMParser().parseFromString(
      `<div class="mixed">
        <div class="chip"><button>Browse more</button></div>
        <div class="chip"><button>Trending</button></div>
        <div class="chip"><button>Mobiles</button></div>
        <div class="card"><a href="/p/1"><img src="/i/1.jpg"><span>Card Title One Long Name</span></a><span>₹999</span></div>
        <div class="card"><a href="/p/2"><img src="/i/2.jpg"><span>Card Title Two Long Name</span></a><span>₹1,499</span></div>
        <div class="card"><a href="/p/3"><img src="/i/3.jpg"><span>Card Title Three Long Name</span></a><span>₹2,499</span></div>
      </div>`,
      "text/html"
    )
    const container = doc.querySelector(".mixed")!
    const groups = groupSiblingsByTolerantSignature(container, { jaccardThreshold: 0.6 })

    // Should produce two separate clusters: chip cluster and card cluster
    expect(groups.size).toBe(2)
    const allMembers = Array.from(groups.values()).flat()
    // Each cluster stays separate — chips don't join cards
    for (const [, members] of groups) {
      if (members[0].querySelector("button")) {
        // Chip cluster: all members have button children
        members.forEach((m) => expect(m.querySelector("button")).not.toBeNull())
      } else {
        // Card cluster: all members have img children
        members.forEach((m) => expect(m.querySelector("img")).not.toBeNull())
      }
    }
    expect(allMembers).toHaveLength(6)
  })

  it("returns empty map when no group has >= 2 members", () => {
    const doc = new DOMParser().parseFromString(
      "<div><p>One</p><h2>Two</h2><span>Three</span></div>",
      "text/html"
    )
    const div = doc.querySelector("div")!
    const groups = groupSiblingsByTolerantSignature(div)
    expect(groups.size).toBe(0)
  })

  it("excludes singletons — a lone child of unique structure forms no cluster", () => {
    const doc = new DOMParser().parseFromString(
      `<ul>
        <li><img /><span>Item 1</span></li>
        <li><img /><span>Item 2</span></li>
        <li><img /><span>Item 3</span></li>
        <header><h1>Title</h1></header>
      </ul>`,
      "text/html"
    )
    const ul = doc.querySelector("ul")!
    const groups = groupSiblingsByTolerantSignature(ul)
    // LI items cluster; HEADER is a singleton — not included
    const allMembers = Array.from(groups.values()).flat()
    expect(allMembers.every((m) => m.tagName === "LI")).toBe(true)
  })
})
