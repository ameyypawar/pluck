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
import { compositeScore } from "./score-signals"
import { groupSiblingsBySignature } from "./signature"
import type { DetectionResult, RecordCandidate } from "./types"

const { MIN_RECORDS } = DETECTION_CONFIG

export interface DetectRecordsOptions {
  /** Override the minimum sibling count (default: MIN_RECORDS). */
  minRecords?: number
}

/**
 * Computes a composite quality score for a group of candidate records.
 *
 * Delegates to compositeScore(container, records) from score-signals.ts.
 *
 * Back-compat overload: when called with only `records`, derives the container
 * from `records[0].parentElement`. Callers that supply the container directly
 * get the accurate nav-demotion signals.
 */
export function scoreCandidate(
  containerOrRecords: Element | Element[],
  records?: Element[]
): number {
  if (Array.isArray(containerOrRecords)) {
    // Legacy call: scoreCandidate(records)
    const recs = containerOrRecords
    const container = recs[0]?.parentElement ?? recs[0]
    if (!container) return 0
    return compositeScore(container, recs)
  }
  // Preferred call: scoreCandidate(container, records)
  return compositeScore(containerOrRecords, records ?? [])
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

      const score = scoreCandidate(el, members)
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
