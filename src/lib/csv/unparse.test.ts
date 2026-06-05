// Pure CSV — no DOM needed; runs on node environment (default)
import { describe, expect, it } from "vitest"

import { escapeField, unparseRows } from "./unparse"

describe("escapeField", () => {
  it("returns plain string when no special chars present", () => {
    expect(escapeField("hello world")).toBe("hello world")
  })

  it("quotes a field containing a comma", () => {
    expect(escapeField("hello, world")).toBe('"hello, world"')
  })

  it("quotes a field containing a double-quote and doubles it", () => {
    expect(escapeField('say "hi"')).toBe('"say ""hi"""')
  })

  it("quotes a field containing a newline", () => {
    expect(escapeField("line1\nline2")).toBe('"line1\nline2"')
  })

  it("quotes a field containing a carriage-return+newline", () => {
    expect(escapeField("line1\r\nline2")).toBe('"line1\r\nline2"')
  })

  it("returns empty string for empty input", () => {
    expect(escapeField("")).toBe("")
  })

  it("guards formula injection for = prefix", () => {
    expect(escapeField("=SUM(A1)")).toBe("'=SUM(A1)")
  })

  it("guards formula injection for + prefix", () => {
    expect(escapeField("+cmd|' /C calc")).toBe("'+cmd|' /C calc")
  })

  it("guards formula injection for - prefix", () => {
    expect(escapeField("-2+3")).toBe("'-2+3")
  })

  it("guards formula injection for @ prefix (also quoted because of comma)", () => {
    // '@SUM(1,2) contains a comma after guarding → must be quoted
    expect(escapeField("@SUM(1,2)")).toBe(`"'@SUM(1,2)"`)
  })

  it("does not guard a normal value that starts with a letter", () => {
    expect(escapeField("Summary")).toBe("Summary")
  })

  it("quotes a guarded formula that also contains special chars", () => {
    // =foo,bar → guarded to '=foo,bar → contains comma → needs quoting
    expect(escapeField("=foo,bar")).toBe(`"'=foo,bar"`)
  })
})

describe("unparseRows", () => {
  it("produces a header row and data rows with CRLF endings", () => {
    const result = unparseRows({
      columns: ["name", "value"],
      rows: [
        { name: "alpha", value: "1" },
        { name: "beta", value: "2" }
      ]
    })
    expect(result).toBe("name,value\r\nalpha,1\r\nbeta,2\r\n")
  })

  it("handles empty cells as bare empty strings (not quoted)", () => {
    const result = unparseRows({
      columns: ["a", "b"],
      rows: [{ a: "x" }]
    })
    // 'b' key missing → empty string
    expect(result).toBe("a,b\r\nx,\r\n")
  })

  it("preserves column order regardless of row key order", () => {
    const result = unparseRows({
      columns: ["z", "a"],
      rows: [{ a: "1", z: "9" }]
    })
    expect(result).toBe("z,a\r\n9,1\r\n")
  })

  it("produces only a header row when rows array is empty", () => {
    const result = unparseRows({ columns: ["x", "y"], rows: [] })
    expect(result).toBe("x,y\r\n")
  })
})
