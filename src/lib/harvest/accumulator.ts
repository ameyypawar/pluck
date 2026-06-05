/**
 * HarvestAccumulator — fingerprint-keyed accumulate-dedupe store for
 * scroll-harvest stabilization.
 *
 * Records are fingerprinted on first insertion (extract-while-mounted) and
 * stored by fingerprint key. Subsequent insertions with the same fingerprint
 * are idempotent — so unmount+remount of the same DOM record is NOT
 * double-counted.
 *
 * The accumulated set is monotonically growing: once a record is stored,
 * it stays even if the DOM element is removed (scrolled off-screen).
 *
 * No side effects, no DOM mutations, no network calls.
 */

import { HARVEST_CONFIG } from "~src/constants/config"
import { extractRow } from "~src/lib/extraction/extract-fields"
import { inferColumns } from "~src/lib/extraction/infer-columns"
import type { ExtractionTable, ExtractedRow } from "~src/lib/extraction/types"

// ---------------------------------------------------------------------------
// Fingerprint
// ---------------------------------------------------------------------------

/**
 * Returns a stable fingerprint string for a record element.
 *
 * Strategy:
 *   1. Check for a stable data-* attribute from STABLE_ID_ATTRS. If present,
 *      the fingerprint is `attrName:value` — unambiguous, O(1), works for
 *      records that are re-created as new DOM nodes (virtual list remount).
 *   2. Fall back to normalised text: lowercase, collapse whitespace runs to a
 *      single space, slice to FINGERPRINT_LEN chars.
 *
 * Two different element instances rendering the same card (same stable-id attr
 * or same visible text) produce the same fingerprint string — the deduplication key.
 */
export function fingerprint(
  record: Element,
  stableIdAttrs: readonly string[] = HARVEST_CONFIG.STABLE_ID_ATTRS
): string {
  // Prefer stable data-* id
  for (const attr of stableIdAttrs) {
    const val = record.getAttribute(attr)
    if (val && val.trim().length > 0) {
      return `${attr}:${val.trim()}`
    }
  }

  // Text-based fallback
  const raw = record.textContent ?? ""
  const normalized = raw.toLowerCase().replace(/\s+/g, " ").trim()
  return normalized.slice(0, HARVEST_CONFIG.FINGERPRINT_LEN)
}

// ---------------------------------------------------------------------------
// HarvestAccumulator
// ---------------------------------------------------------------------------

/**
 * Accumulates harvested records across multiple scroll steps.
 *
 * Each record is extracted (while mounted) on its first insertion and stored
 * by its fingerprint. Subsequent insertions of the same fingerprint are no-ops.
 *
 * Usage:
 *   const acc = new HarvestAccumulator()
 *   // In scroll loop or MutationObserver callback:
 *   acc.accumulate(mountedRecords)   // batch
 *   acc.add(singleRecord)             // single
 *   // After settle:
 *   const table = acc.toTable()
 */
export class HarvestAccumulator {
  private readonly store = new Map<string, ExtractedRow>()

  /** Number of unique records accumulated so far. */
  get size(): number {
    return this.store.size
  }

  /**
   * Adds a single record element to the accumulator (extract-while-mounted).
   * Idempotent: calling with the same fingerprint multiple times is a no-op.
   */
  add(record: Element): void {
    const fp = fingerprint(record)
    if (this.store.has(fp)) return
    this.store.set(fp, extractRow(record))
  }

  /**
   * Adds all records in the array to the accumulator.
   * Idempotent: duplicate fingerprints within or across calls are ignored.
   */
  accumulate(records: Element[]): void {
    for (const record of records) {
      this.add(record)
    }
  }

  /**
   * Returns the number of NEW records added since `prevSize`.
   * Used by the settle loop to detect zero-new-fingerprint steps.
   */
  countNewSince(prevSize: number): number {
    return this.size - prevSize
  }

  /**
   * Builds and returns the final ExtractionTable from all accumulated rows.
   * Uses the same inferColumns logic as buildTable so the output shape is
   * identical to what list-detector.ts produces for the non-accumulating path.
   */
  toTable(): ExtractionTable {
    const rows = Array.from(this.store.values())
    const columns = inferColumns(rows)
    return { columns, rows }
  }
}
