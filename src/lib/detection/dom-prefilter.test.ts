// @vitest-environment happy-dom
/**
 * Tests for the DOM pre-filter: isAdElement token inspection and prefilter().
 */
import { describe, expect, it } from "vitest"

import { isAdElement, prefilter } from "./dom-prefilter"

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

function makeEl(tag: string, attrs: Record<string, string> = {}): Element {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v)
  }
  return el
}

// ---------------------------------------------------------------------------
// isAdElement — MUST match
// ---------------------------------------------------------------------------

describe("isAdElement — must match ad elements", () => {
  it("matches class=adsbygoogle", () => {
    expect(isAdElement(makeEl("div", { class: "adsbygoogle" }))).toBe(true)
  })

  it("matches class=ad-slot (sub-token 'ad')", () => {
    expect(isAdElement(makeEl("div", { class: "ad-slot" }))).toBe(true)
  })

  it("matches class=advert-block (sub-token 'advert')", () => {
    expect(isAdElement(makeEl("div", { class: "advert-block" }))).toBe(true)
  })

  it("matches class=sponsored-card (sub-token 'sponsored')", () => {
    expect(isAdElement(makeEl("div", { class: "sponsored-card" }))).toBe(true)
  })

  it("matches class=promo (exact token 'promo')", () => {
    expect(isAdElement(makeEl("div", { class: "promo" }))).toBe(true)
  })

  it("matches id=ad-top (id token 'ad')", () => {
    expect(isAdElement(makeEl("div", { id: "ad-top" }))).toBe(true)
  })

  it("matches class=advertisement (ADVERT_RE)", () => {
    expect(isAdElement(makeEl("div", { class: "advertisement" }))).toBe(true)
  })

  it("matches class=advert (ADVERT_RE exact)", () => {
    expect(isAdElement(makeEl("div", { class: "advert" }))).toBe(true)
  })

  it("matches class=promotion (sub-token 'promotion')", () => {
    expect(isAdElement(makeEl("div", { class: "promotion" }))).toBe(true)
  })

  it("matches class=ads (exact token 'ads')", () => {
    expect(isAdElement(makeEl("div", { class: "ads" }))).toBe(true)
  })

  it("matches multiple classes where only one is an ad token", () => {
    expect(isAdElement(makeEl("div", { class: "hero-banner sponsored" }))).toBe(true)
  })

  it("matches id=adsbygoogle", () => {
    expect(isAdElement(makeEl("ins", { id: "adsbygoogle" }))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// isAdElement — MUST NOT match
// ---------------------------------------------------------------------------

describe("isAdElement — must NOT match non-ad elements", () => {
  it("does NOT match class=lead-block (sub-tokens: lead, block — neither ad)", () => {
    expect(isAdElement(makeEl("div", { class: "lead-block" }))).toBe(false)
  })

  it("does NOT match class=download-grid", () => {
    expect(isAdElement(makeEl("div", { class: "download-grid" }))).toBe(false)
  })

  it("does NOT match class=breadcrumbs (no ad sub-token)", () => {
    expect(isAdElement(makeEl("nav", { class: "breadcrumbs" }))).toBe(false)
  })

  it("does NOT match class=thread-list", () => {
    expect(isAdElement(makeEl("ul", { class: "thread-list" }))).toBe(false)
  })

  it("does NOT match class=read-feed (sub-tokens: read, feed)", () => {
    expect(isAdElement(makeEl("div", { class: "read-feed" }))).toBe(false)
  })

  it("does NOT match class=header", () => {
    expect(isAdElement(makeEl("div", { class: "header" }))).toBe(false)
  })

  it("does NOT match class=upload-panel", () => {
    expect(isAdElement(makeEl("div", { class: "upload-panel" }))).toBe(false)
  })

  it("does NOT match element with no class or id", () => {
    expect(isAdElement(makeEl("div"))).toBe(false)
  })

  it("does NOT match class=product-card (no ad token)", () => {
    expect(isAdElement(makeEl("div", { class: "product-card" }))).toBe(false)
  })

  it("does NOT match class=loading-indicator", () => {
    expect(isAdElement(makeEl("div", { class: "loading-indicator" }))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// prefilter() round-trip
// ---------------------------------------------------------------------------

describe("prefilter() — skip-set membership", () => {
  it("adds a nav element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<nav id="site-nav"><a>Home</a></nav><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const nav = root.querySelector("nav")!
    expect(skip.has(nav)).toBe(true)
  })

  it("adds an aside to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<aside class="sidebar"><p>Sidebar</p></aside><main><p>Content</p></main>`
    const skip = prefilter(root)
    const aside = root.querySelector("aside")!
    expect(skip.has(aside)).toBe(true)
  })

  it("adds an ins.adsbygoogle element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<ins class="adsbygoogle" data-ad-slot="1234"></ins><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const ins = root.querySelector("ins.adsbygoogle")!
    expect(skip.has(ins)).toBe(true)
  })

  it("adds an element with class=ad-slot to the skip-set (token-based pass)", () => {
    const root = document.createElement("div")
    root.innerHTML = `<div class="ad-slot"><p>Ad</p></div><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const adSlot = root.querySelector(".ad-slot")!
    expect(skip.has(adSlot)).toBe(true)
  })

  it("adds an element with class=advert-block to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<div class="advert-block"><div class="advert-inner">X</div></div><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const block = root.querySelector(".advert-block")!
    expect(skip.has(block)).toBe(true)
  })

  it("adds an element with id=ad-top to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<div id="ad-top"><ins class="adsbygoogle"></ins></div><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const adTop = root.querySelector("#ad-top")!
    expect(skip.has(adTop)).toBe(true)
  })

  it("does NOT add a class=lead-block element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<div class="lead-block"><p>Lead</p></div><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const lead = root.querySelector(".lead-block")!
    expect(skip.has(lead)).toBe(false)
  })

  it("does NOT add a class=download-grid element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<div class="download-grid"><p>Downloads</p></div>`
    const skip = prefilter(root)
    const grid = root.querySelector(".download-grid")!
    expect(skip.has(grid)).toBe(false)
  })

  it("adds [aria-hidden=true] element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<nav aria-hidden="true"><ul><li>X</li></ul></nav><ul><li>A</li></ul>`
    const skip = prefilter(root)
    const hiddenNav = root.querySelector("[aria-hidden=true]")!
    expect(skip.has(hiddenNav)).toBe(true)
  })

  it("does NOT add a class=thread-list element to the skip-set", () => {
    const root = document.createElement("div")
    root.innerHTML = `<ul class="thread-list"><li>Thread</li></ul>`
    const skip = prefilter(root)
    const list = root.querySelector(".thread-list")!
    expect(skip.has(list)).toBe(false)
  })
})
