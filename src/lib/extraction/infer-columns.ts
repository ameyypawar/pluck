/**
 * Column inference from a set of extracted rows.
 *
 * Determines which columns are present in enough rows to be included in the
 * CSV export, then produces a stable ordered column list.
 */

import { EXPORT_CONFIG } from "~src/constants/config"

import { extractRow } from "./extract-fields"
import type { ColumnSpec, ExtractionTable, ExtractedRow } from "./types"

/**
 * Infers the export column set from an array of extracted rows.
 *
 * Rules:
 *   1. A column is included only if it is present in at least
 *      `COLUMN_PRESENCE_THRESHOLD` fraction of rows.
 *   2. Columns are ordered by presence count (desc), then by first-seen row
 *      index (asc) to break ties deterministically.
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

  // Filter by presence threshold and build ColumnSpec list
  const specs: ColumnSpec[] = []
  for (const [key, presenceCount] of presenceCounts) {
    if (presenceCount >= minPresence) {
      specs.push({
        key,
        presenceCount,
        firstSeenIndex: firstSeen.get(key) ?? 0
      })
    }
  }

  // Sort: presence count desc, then first-seen index asc
  specs.sort((a, b) => {
    if (b.presenceCount !== a.presenceCount) {
      return b.presenceCount - a.presenceCount
    }
    return a.firstSeenIndex - b.firstSeenIndex
  })

  return specs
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
