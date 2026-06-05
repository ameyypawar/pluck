/**
 * Types for the extraction layer — converting detected record elements into
 * structured tabular data ready for CSV export.
 */

/** A single extracted row: a map from column key to cell string value. */
export type ExtractedRow = Record<string, string>

/** Describes a column in the final export table. */
export interface ColumnSpec {
  /** The column key / header label. */
  key: string
  /** Number of rows in which this column appeared. */
  presenceCount: number
  /** Index of the first row where this column appeared (for stable ordering). */
  firstSeenIndex: number
}

/** The final structured table ready for CSV serialization. */
export interface ExtractionTable {
  /** Ordered column descriptors. */
  columns: ColumnSpec[]
  /** Extracted rows in document order. */
  rows: ExtractedRow[]
}
