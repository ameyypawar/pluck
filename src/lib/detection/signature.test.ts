// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import {
  childTagSignature,
  groupSiblingsBySignature,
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
