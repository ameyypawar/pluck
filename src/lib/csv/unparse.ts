/**
 * Minimal RFC-4180 CSV serializer.
 *
 * No external dependencies — pure string operations only.
 */

/** Characters that require a field to be quoted per RFC 4180. */
const NEEDS_QUOTING_RE = /[,"\n\r]/

/**
 * Characters that indicate a formula-injection attempt.
 * Spreadsheet applications (Excel, Sheets) evaluate cells starting with
 * these characters as formulas when opened, which is a security risk.
 */
const FORMULA_START_RE = /^[=+\-@]/

/**
 * Escapes a single CSV field value according to RFC 4180.
 *
 * - Fields that contain a comma, double-quote, newline, or carriage-return
 *   are wrapped in double quotes.
 * - Internal double-quote characters are escaped by doubling them.
 * - Empty values are returned as an empty bare string (not `""`).
 * - Values that start with `= + - @` are prefixed with a single quote to
 *   prevent spreadsheet formula injection.
 */
export function escapeField(value: string): string {
  if (value === "" || value == null) return ""

  const str = String(value)

  // Guard against formula injection before checking quoting
  const guarded = FORMULA_START_RE.test(str) ? `'${str}` : str

  if (NEEDS_QUOTING_RE.test(guarded)) {
    // Escape internal quotes by doubling, then wrap in quotes
    return `"${guarded.replace(/"/g, '""')}"`
  }

  return guarded
}

/**
 * A table representation: an array of column names plus an array of row
 * objects where each key is a column name and each value is a cell string.
 */
export interface CsvTable {
  columns: string[]
  rows: Record<string, string>[]
}

/**
 * Serializes a table to RFC-4180 CSV with CRLF line endings.
 *
 * - The first row is a header row using `columns` in order.
 * - Each subsequent row is produced by looking up each column key in order.
 * - Missing cell values are rendered as empty bare strings (not quoted).
 * - Line endings are `\r\n` throughout (including after the last row).
 */
export function unparseRows(table: CsvTable): string {
  const CRLF = "\r\n"

  const headerRow = table.columns.map(escapeField).join(",")
  const dataRows = table.rows.map((row) =>
    table.columns.map((col) => escapeField(row[col] ?? "")).join(",")
  )

  return [headerRow, ...dataRows].join(CRLF) + CRLF
}
