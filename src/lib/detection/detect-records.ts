/**
 * Core record-detection algorithm.
 *
 * Walks the DOM tree, groups siblings by tag signature, filters noise, and
 * scores each candidate group. Returns results sorted by score descending.
 *
 * No mutations to the DOM. No network calls. No side effects.
 */

import { DETECTION_CONFIG } from "~src/constants/config"

import { isWithinSkipped, prefilter } from "./dom-prefilter"
import { groupSiblingsBySignature } from "./signature"
import type { DetectionResult, RecordCandidate } from "./types"

const { MIN_RECORDS, SCORE_WEIGHTS, MAX_RECORDS_FOR_SCORE } = DETECTION_CONFIG

export interface DetectRecordsOptions {
  /** Override the minimum sibling count (default: MIN_RECORDS). */
  minRecords?: number
}

/**
 * Computes a composite quality score for a group of candidate records.
 *
 * Score components (each 0..1, weighted by SCORE_WEIGHTS):
 *   - recordCount:       more records is better, saturates at MAX_RECORDS_FOR_SCORE
 *   - uniformity:        low variance in child-element count per record is better
 *   - depthConsistency:  records at consistent DOM depth score higher
 *   - textDensity:       fraction of records that have non-trivial text content
 */
export function scoreCandidate(records: Element[]): number {
  const n = records.length

  // --- Record count component ---
  const countScore = Math.min(n / MAX_RECORDS_FOR_SCORE, 1)

  // --- Uniformity component (low variance in child count is better) ---
  const childCounts = records.map((r) => r.children.length)
  const mean = childCounts.reduce((s, c) => s + c, 0) / n
  const variance =
    childCounts.reduce((s, c) => s + (c - mean) ** 2, 0) / n
  // Normalise: variance of 0 → 1.0; variance of 4+ → ~0
  const uniformityScore = Math.max(0, 1 - variance / 4)

  // --- Depth consistency (all records at same depth from body) ---
  const depths = records.map((r) => {
    let d = 0
    let cur: Element | null = r
    while (cur?.parentElement) {
      d++
      cur = cur.parentElement
    }
    return d
  })
  const depthMean = depths.reduce((s, d) => s + d, 0) / n
  const depthVariance = depths.reduce((s, d) => s + (d - depthMean) ** 2, 0) / n
  const depthScore = Math.max(0, 1 - depthVariance / 2)

  // --- Text density ---
  const withText = records.filter(
    (r) => (r.textContent?.trim().length ?? 0) > 0
  ).length
  const textDensityScore = withText / n

  return (
    SCORE_WEIGHTS.recordCount * countScore +
    SCORE_WEIGHTS.uniformityPenalty * uniformityScore +
    SCORE_WEIGHTS.depthConsistency * depthScore +
    SCORE_WEIGHTS.textDensity * textDensityScore
  )
}

/**
 * Recursively walks all elements within `root`, collecting candidate record
 * groups. Returns candidates sorted by score descending.
 */
function collectCandidates(
  root: Element,
  skipSet: Set<Element>,
  minRecords: number
): RecordCandidate[] {
  const candidates: RecordCandidate[] = []
  const visited = new Set<Element>()

  function walk(el: Element): void {
    if (visited.has(el)) return
    visited.add(el)

    // Skip elements inside the prefilter set
    if (isWithinSkipped(el, skipSet, root)) return

    const groups = groupSiblingsBySignature(el)

    for (const [sig, members] of groups) {
      if (members.length < minRecords) continue

      // Skip this group if the container (el) itself is in the skip-set or
      // any group member is within the skip-set
      if (skipSet.has(el)) continue
      const anyMemberSkipped = members.some((m) =>
        isWithinSkipped(m, skipSet, root)
      )
      if (anyMemberSkipped) continue

      const score = scoreCandidate(members)
      const depth = (() => {
        let d = 0
        let cur: Element | null = el
        while (cur?.parentElement) {
          d++
          cur = cur.parentElement
        }
        return d
      })()

      const sampleText = members[0]?.textContent?.trim().slice(0, 80) ?? ""

      candidates.push({
        container: el,
        records: members,
        signature: sig,
        score,
        depth,
        sampleText
      })
    }

    // Continue walking into children
    for (const child of Array.from(el.children)) {
      walk(child)
    }
  }

  walk(root)
  return candidates.sort((a, b) => b.score - a.score)
}

/**
 * Detects repeated record groups within `root` (defaults to `document.body`).
 *
 * Returns a `DetectionResult` with candidates sorted by score descending and
 * the best candidate as `chosen`. Returns `chosen: null` when no candidates
 * meet the minimum threshold.
 */
export function detectRecords(
  root: Element = document.body,
  opts: DetectRecordsOptions = {}
): DetectionResult {
  const minRecords = opts.minRecords ?? MIN_RECORDS
  const skipSet = prefilter(root)
  const candidates = collectCandidates(root, skipSet, minRecords)

  return {
    candidates,
    chosen: candidates[0] ?? null
  }
}
