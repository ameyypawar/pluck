/**
 * Core domain types for ListPick's detection pipeline.
 *
 * FieldSpec and SelectorSource are v2 seams — they are defined here so the
 * detection layer can reference them even though manual-pick workflows are not
 * yet implemented in v1.
 */

/** How a selector was obtained. */
export type SelectorSource = "auto-detect" | "manual-pick"

/** Describes a single extractable field within a detected record. */
export interface FieldSpec {
  /** Logical column name inferred from the DOM structure. */
  key: string
  /** CSS selector relative to the record root element. */
  selector: string
  /** Attribute to read; if absent, `textContent` is used. */
  attr?: string
  /** Whether this field was auto-detected or manually specified. */
  source: "auto" | "manual"
}

/**
 * A candidate group of sibling elements that may represent a list of records.
 * Produced by `detectRecords` and scored before returning a `DetectionResult`.
 */
export interface RecordCandidate {
  /** The common parent element that contains all sibling records. */
  container: Element
  /** The sibling elements identified as individual records. */
  records: Element[]
  /** Tag-based signature string used for grouping siblings. */
  signature: string
  /** Composite quality score (higher is better). */
  score: number
  /** DOM depth of the container element. */
  depth: number
  /** Preview text sampled from the first record. */
  sampleText: string
  /**
   * Inferred column/field names from buildTable on a small sample.
   * Populated in the content script after detection; empty array before enrichment.
   */
  fields: string[]
  /**
   * Human-readable content sample from the title-ish field of the first record.
   * Populated in the content script after detection; empty string before enrichment.
   */
  contentSample: string
  /**
   * Stable identity string for this candidate. Built from container structure +
   * signature so HIGHLIGHT/PREVIEW/HARVEST can resolve a candidate by id
   * rather than by positional array index.
   */
  candidateId: string
}

/**
 * Three-state virtualization classification derived from child-count vs
 * scrollHeight samples collected during an accumulating scroll harvest.
 *
 *   "appending"  — DOM nodes grow and are retained as you scroll
 *   "replacing"  — child count stays roughly constant while scrollHeight grows
 *                  (classic virtual/windowed renderer)
 *   "static"     — neither pattern detected (finite static list)
 */
export type VirtualizationState = "appending" | "replacing" | "static"

/** The final result returned by `detectRecords`. */
export interface DetectionResult {
  /** All candidates sorted by score descending. */
  candidates: RecordCandidate[]
  /** The highest-scored candidate, or null if none found. */
  chosen: RecordCandidate | null
}
