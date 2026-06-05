// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import { loadFixture } from "~src/lib/__fixtures__/load-fixture"

import { detectRecords } from "./detect-records"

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
