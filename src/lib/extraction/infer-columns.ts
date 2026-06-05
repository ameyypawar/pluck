/**
 * Column inference from a set of extracted rows.
 *
 * Determines which columns are present in enough rows to be included in the
 * CSV export, then produces a stable ordered column list.
 */

import { EXPORT_CONFIG } from "~src/constants/config"

import { extractRow } from "./extract-fields"
import type { ColumnSpec, ExtractionTable, ExtractedRow, FieldKind } from "./types"

/**
 * Fixed semantic column order.
 *
 * Semantic columns are always included if present in ≥1 row (optional fields
 * become empty-celled stable columns rather than being dropped). Non-semantic
 * fallback columns (text_N, etc.) still apply the presence threshold.
 *
 * Order: most-useful data first (title before url, price before image), so
 * the side-panel preview shows the most informative fields.
 */
const SEMANTIC_ORDER: string[] = [
  "title",
  "price",
  "list_price",
  "rating",
  "review_count",
  "bought",
  "url",
  "image"
]

const SEMANTIC_SET = new Set(SEMANTIC_ORDER)

/**
 * Infers the export column set from an array of extracted rows.
 *
 * Rules:
 *   1. Semantic columns (title, price, rating, etc.) are included if they
 *      appear in ≥1 row; they are ordered by SEMANTIC_ORDER.
 *   2. Fallback columns (text_N) are included only if present in at least
 *      `COLUMN_PRESENCE_THRESHOLD` fraction of rows.
 *   3. Within fallback columns, order is presence count (desc) then
 *      first-seen (asc).
 */
export function inferColumns(rows: ExtractedRow[]): ColumnSpec[] {
  if (rows.length === 0) return []

  const threshold = EXPORT_CONFIG.COLUMN_PRESENCE_THRESHOLD
  const minPresence = Math.ceil(rows.length * threshold)

  // Count presence and track first-seen index per key
  const presenceCounts = new Map<string, number>()
  const firstSeen = new Map<string, number>()

  rows.forEach((row, rowIndex) => {
    for (const key of Object.keys(row)) {
      presenceCounts.set(key, (presenceCounts.get(key) ?? 0) + 1)
      if (!firstSeen.has(key)) {
        firstSeen.set(key, rowIndex)
      }
    }
  })

  // Build ColumnSpec list: semantic keys first (min presence = 1),
  // then fallback keys (min presence = threshold)
  const specs: ColumnSpec[] = []
  const seenKeys = new Set<string>()

  // 1. Semantic columns in fixed order (include if present in any row)
  for (const key of SEMANTIC_ORDER) {
    const presenceCount = presenceCounts.get(key)
    if (presenceCount !== undefined && presenceCount >= 1) {
      const kind = key as FieldKind
      specs.push({
        key,
        presenceCount,
        firstSeenIndex: firstSeen.get(key) ?? 0,
        kind
      })
      seenKeys.add(key)
    }
  }

  // 2. Non-semantic fallback columns with presence threshold
  const fallbackSpecs: ColumnSpec[] = []
  for (const [key, presenceCount] of presenceCounts) {
    if (seenKeys.has(key)) continue
    if (SEMANTIC_SET.has(key)) continue
    if (presenceCount >= minPresence) {
      fallbackSpecs.push({
        key,
        presenceCount,
        firstSeenIndex: firstSeen.get(key) ?? 0
      })
    }
  }

  // Sort fallback by presence desc, then first-seen asc
  fallbackSpecs.sort((a, b) => {
    if (b.presenceCount !== a.presenceCount) {
      return b.presenceCount - a.presenceCount
    }
    return a.firstSeenIndex - b.firstSeenIndex
  })

  return specs.concat(fallbackSpecs)
}

/**
 * Extracts all records into rows and infers the column set, producing a table
 * ready for CSV serialization.
 */
export function buildTable(records: Element[]): ExtractionTable {
  const rows = records.map(extractRow)
  const columns = inferColumns(rows)
  return { columns, rows }
}
