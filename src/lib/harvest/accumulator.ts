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
import { extractRow, isPlaceholderImage } from "~src/lib/extraction/extract-fields"
import { inferColumns } from "~src/lib/extraction/infer-columns"
import type { ExtractionTable, ExtractedRow } from "~src/lib/extraction/types"

/**
 * When true, `add()` will upgrade the `image` field of an already-stored row
 * when the stored image is empty/placeholder AND the new extraction yields a
 * real (non-placeholder) URL. Only the image field is touched; all other fields
 * are immutable once stored (monotonic dedupe invariant preserved).
 */
const IMAGE_UPGRADE = true

// ---------------------------------------------------------------------------
// Fingerprint
// ---------------------------------------------------------------------------

/**
 * Returns a stable fingerprint string for a record element.
 *
 * Strategy:
 *   1. Check for a stable data-* attribute from STABLE_ID_ATTRS. If the
 *      candidate id-attr value is found, use it — but guard against a
 *      mislabeled "stable" attribute that is actually positional: if a
 *      collision-check map is supplied and the same id-key already maps to
 *      a different normalized text, fall back to the text fingerprint so
 *      distinct records are never silently merged.
 *   2. Fall back to normalised text: lowercase, collapse whitespace runs to a
 *      single space, slice to FINGERPRINT_LEN chars.
 *
 * Two different element instances rendering the same card (same stable-id attr
 * or same visible text) produce the same fingerprint string — the deduplication key.
 */
export function fingerprint(
  record: Element,
  stableIdAttrs: readonly string[] = HARVEST_CONFIG.STABLE_ID_ATTRS,
  /** Optional: pass the accumulator's idAttrTextMap to detect per-attr
   *  collisions. Key = `attrName:value`, value = normalised text already seen. */
  idAttrTextMap?: Map<string, string>
): string {
  const rawText = record.textContent ?? ""
  const normalizedText = rawText.toLowerCase().replace(/\s+/g, " ").trim()

  // Prefer stable data-* id
  for (const attr of stableIdAttrs) {
    const val = record.getAttribute(attr)
    if (val && val.trim().length > 0) {
      const key = `${attr}:${val.trim()}`
      // Collision guard: if a different normalized text is already mapped to
      // this key, the attribute is not truly stable — fall through to text fp.
      if (idAttrTextMap) {
        const seenText = idAttrTextMap.get(key)
        if (seenText === undefined) {
          // First time we see this key — register it.
          idAttrTextMap.set(key, normalizedText.slice(0, HARVEST_CONFIG.FINGERPRINT_LEN))
          return key
        }
        const isSameRecord =
          seenText === normalizedText.slice(0, HARVEST_CONFIG.FINGERPRINT_LEN)
        if (!isSameRecord) {
          // Collision: same attr value, different text — attribute is not stable.
          // Fall through to text fingerprint.
          break
        }
        return key
      }
      return key
    }
  }

  // Text-based fallback
  return normalizedText.slice(0, HARVEST_CONFIG.FINGERPRINT_LEN)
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
  /**
   * Tracks the first normalised text seen for each `attrName:value` key so the
   * collision guard in fingerprint() can detect positional-attribute reuse.
   */
  private readonly idAttrTextMap = new Map<string, string>()

  /** Number of unique records accumulated so far. */
  get size(): number {
    return this.store.size
  }

  /**
   * Adds a single record element to the accumulator (extract-while-mounted).
   *
   * On first insertion: extracts and stores the row.
   * On repeat insertion with the same fingerprint: normally a no-op, BUT when
   * IMAGE_UPGRADE is enabled and the stored row's image field is empty/placeholder
   * while the new extraction yields a real URL, upgrades only the image field.
   * All other fields remain immutable (monotonic dedupe invariant preserved).
   */
  add(record: Element): void {
    const fp = fingerprint(record, HARVEST_CONFIG.STABLE_ID_ATTRS, this.idAttrTextMap)
    if (this.store.has(fp)) {
      // Possible image upgrade: the element may now have a real src settled
      if (IMAGE_UPGRADE) {
        const stored = this.store.get(fp)!
        if (isPlaceholderImage(stored["image"] ?? "")) {
          const fresh = extractRow(record)
          if (!isPlaceholderImage(fresh["image"] ?? "")) {
            stored["image"] = fresh["image"]
          }
        }
      }
      return
    }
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
