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
import {
  groupSiblingsBySignature,
  groupSiblingsByTolerantSignature
} from "./signature"
import type { DetectionResult, RecordCandidate } from "./types"

const { MIN_RECORDS, TOLERANT_JACCARD, MAX_PEER_WRAPPERS } = DETECTION_CONFIG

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

/** Compute DOM depth of an element relative to the document root. */
function domDepth(el: Element): number {
  let d = 0
  let cur: Element | null = el
  while (cur?.parentElement) {
    d++
    cur = cur.parentElement
  }
  return d
}

/**
 * Builds a RecordCandidate from the given container and records.
 * Includes the required fields/contentSample/candidateId with empty defaults
 * (populated later by the content-script enrichment step).
 */
function makeCandidate(
  container: Element,
  records: Element[],
  signature: string
): RecordCandidate {
  const score = scoreCandidate(container, records)
  const depth = domDepth(container)
  const sampleText = records[0]?.textContent?.trim().slice(0, 80) ?? ""
  return {
    container,
    records,
    signature,
    score,
    depth,
    sampleText,
    fields: [],
    contentSample: "",
    candidateId: ""
  }
}

/**
 * Returns a class-shape key for structural-peer comparison.
 * Uses the sorted class list so that "card row-item" and "row-item card" are
 * treated as the same shape. Falls back to an empty string for classless elements.
 */
function classShape(el: Element): string {
  const cls = el.getAttribute("class") ?? ""
  return cls
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ")
}

/**
 * Merges per-row-wrapper candidates whose containers are structural peers
 * (same parent, same tag, same class-shape) into a single candidate whose
 * container is the common ancestor.
 *
 * Only triggers when there are at least MAX_PEER_WRAPPERS containers with the
 * same core signature — a single-row grid is left untouched.
 *
 * The merged candidate's signature is the shared core signature.
 * The merged candidate's container is the grandparent (common ancestor).
 *
 * Subsumed per-row candidates are dropped from the output.
 */
function mergeStructuralPeers(
  candidates: RecordCandidate[],
  skipSet: Set<Element>,
  root: Element
): RecordCandidate[] {
  // Group candidates by their core signature
  const bySig = new Map<string, RecordCandidate[]>()
  for (const c of candidates) {
    const existing = bySig.get(c.signature)
    if (existing) {
      existing.push(c)
    } else {
      bySig.set(c.signature, [c])
    }
  }

  const merged: RecordCandidate[] = []
  const subsumed = new Set<RecordCandidate>()

  for (const [sig, group] of bySig) {
    if (group.length < MAX_PEER_WRAPPERS) continue

    // Find structural-peer subsets: containers that share the same grandparent,
    // same own tagName, and same class-shape.
    const peerMap = new Map<string, RecordCandidate[]>()

    for (const c of group) {
      const gp = c.container.parentElement?.parentElement
      if (!gp) continue
      // Grandparent must not be in the skip-set
      if (isWithinSkipped(gp, skipSet, root)) continue

      const key = `${gp.tagName}::${gp.getAttribute("class") ?? ""}` +
        `@@${c.container.tagName}::${classShape(c.container)}`
      const existing = peerMap.get(key)
      if (existing) {
        existing.push(c)
      } else {
        peerMap.set(key, [c])
      }
    }

    for (const peers of peerMap.values()) {
      if (peers.length < MAX_PEER_WRAPPERS) continue

      // Verify all peer containers actually share the same immediate parent
      const parentEl = peers[0].container.parentElement
      if (!parentEl) continue
      if (!peers.every((p) => p.container.parentElement === parentEl)) continue

      // The common ancestor is the grandparent = parentEl
      const commonAncestor = parentEl

      // Union all records
      const allRecords = peers.flatMap((p) => p.records)

      // Build merged candidate
      const mergedCandidate = makeCandidate(commonAncestor, allRecords, sig)

      merged.push(mergedCandidate)
      for (const p of peers) {
        subsumed.add(p)
      }
    }
  }

  // Return: non-subsumed originals + merged candidates
  return [
    ...candidates.filter((c) => !subsumed.has(c)),
    ...merged
  ]
}

/**
 * Suppresses inner candidates that are fully contained within outer candidates'
 * records, when the outer candidate is viable (score ≥ inner score).
 *
 * For each (outer, inner) pair: if outer.container.contains(inner.container)
 * AND a sampled inner record is a descendant of some outer record
 * AND outer.score >= inner.score → drop inner.
 *
 * This prevents a deal-panel nested inside a card from outscoring the card cluster.
 */
function suppressSubsumedCandidates(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  const suppressed = new Set<RecordCandidate>()

  for (let i = 0; i < candidates.length; i++) {
    const outer = candidates[i]
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue
      if (suppressed.has(outer)) continue
      const inner = candidates[j]
      if (suppressed.has(inner)) continue

      // Containment: outer container must contain inner container
      if (!outer.container.contains(inner.container)) continue

      // Verify a sampled inner record is a descendant of some outer record
      const sampleInner = inner.records[0]
      if (!sampleInner) continue
      const innerDescendsFromOuter = outer.records.some((outerRecord) =>
        outerRecord.contains(sampleInner)
      )
      if (!innerDescendsFromOuter) continue

      // Score gate: only suppress when outer is viable (score ≥ inner)
      if (outer.score < inner.score) continue

      suppressed.add(inner)
    }
  }

  return candidates.filter((c) => !suppressed.has(c))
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

    // Union exact + tolerant groupings so existing fixtures keep their
    // candidates unchanged while variable-child cards also get picked up.
    const exactGroups = groupSiblingsBySignature(el)
    const tolerantGroups = groupSiblingsByTolerantSignature(el, {
      jaccardThreshold: TOLERANT_JACCARD
    })

    // Merge both maps: prefer tolerant group when signatures overlap on members
    const allGroups = new Map<string, Element[]>()
    for (const [sig, members] of exactGroups) {
      allGroups.set(sig, members)
    }
    for (const [sig, members] of tolerantGroups) {
      // Only add tolerant group if it introduces more members than exact already covers
      if (!allGroups.has(sig)) {
        allGroups.set(sig, members)
      } else {
        const existing = allGroups.get(sig)!
        if (members.length > existing.length) {
          allGroups.set(sig, members)
        }
      }
    }

    for (const [sig, members] of allGroups) {
      if (members.length < minRecords) continue

      // Skip this group if the container (el) itself is in the skip-set or
      // any group member is within the skip-set
      if (skipSet.has(el)) continue
      const anyMemberSkipped = members.some((m) =>
        isWithinSkipped(m, skipSet, root)
      )
      if (anyMemberSkipped) continue

      candidates.push(makeCandidate(el, members, sig))
    }

    // Continue walking into children
    for (const child of Array.from(el.children)) {
      walk(child)
    }
  }

  walk(root)

  // Lever B: merge per-row-wrapper candidates into a single cross-wrapper candidate
  const afterMerge = mergeStructuralPeers(candidates, skipSet, root)

  // Lever D: suppress inner candidates fully contained within stronger outer candidates
  const afterSuppress = suppressSubsumedCandidates(afterMerge)

  return afterSuppress.sort((a, b) => b.score - a.score)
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
