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
  childTagMultiset,
  groupSiblingsBySignature,
  groupSiblingsByTolerantSignature
} from "./signature"
import type { DetectionResult, RecordCandidate } from "./types"

const { MIN_RECORDS, TOLERANT_JACCARD } = DETECTION_CONFIG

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

// ---------------------------------------------------------------------------
// Global leaf-level helpers
// ---------------------------------------------------------------------------

/**
 * Returns the "core signature" of an element: its own tag name plus a sorted,
 * deduplicated set of its direct children's tag names.
 *
 * Example: DIV with children A, IMG, SPAN, SPAN → "DIV|A,IMG,SPAN"
 *
 * Using a set (not an ordered list) means that cross-row cards with the same
 * tag composition hash identically regardless of child ordering or row/depth.
 * Reuses childTagMultiset from signature.ts.
 */
function coreSignature(el: Element): string {
  const tags = [...childTagMultiset(el).keys()].sort().join(",")
  return `${el.tagName}|${tags}`
}

/**
 * Returns the lowest common ancestor of a set of elements.
 * Intersects ancestor chains from the root down; returns the deepest element
 * that is an ancestor of (or equal to) every element in the set.
 */
function lowestCommonAncestor(elements: Element[]): Element {
  if (elements.length === 0) throw new Error("lowestCommonAncestor: empty array")
  if (elements.length === 1) return elements[0].parentElement ?? elements[0]

  // Build ancestor chain for the first element (root → el, stored deepest-first)
  function ancestorChain(el: Element): Element[] {
    const chain: Element[] = []
    let cur: Element | null = el
    while (cur) {
      chain.push(cur)
      cur = cur.parentElement
    }
    chain.reverse() // now [document.documentElement, ..., el]
    return chain
  }

  let chain = ancestorChain(elements[0])

  for (let i = 1; i < elements.length; i++) {
    const other = ancestorChain(elements[i])
    // Intersect: find how many leading elements are equal
    const len = Math.min(chain.length, other.length)
    let commonLen = 0
    for (let j = 0; j < len; j++) {
      if (chain[j] === other[j]) {
        commonLen = j + 1
      } else {
        break
      }
    }
    chain = chain.slice(0, commonLen)
  }

  return chain[chain.length - 1] ?? elements[0]
}

/**
 * Walks every non-skipped element under `root`; accumulates all elements
 * sharing a coreSignature into groups regardless of which parent contains them.
 * Drops groups smaller than minRecords. For each retained group, computes the
 * lowest common ancestor as the container and builds a candidate.
 *
 * LCA-sanity guard: rejects a group whose LCA is `root` or `document.body`
 * when its members span genuinely unrelated subtrees (max depth gap > 4).
 * This is conservative — the prefilter has already excised chrome and ads.
 */
function collectGlobalSignatureCandidates(
  root: Element,
  skipSet: Set<Element>,
  minRecords: number
): RecordCandidate[] {
  const bySig = new Map<string, Element[]>()

  // Iterative walk to avoid call-stack limits on deep DOMs
  const stack: Element[] = [root]
  while (stack.length > 0) {
    const el = stack.pop()!
    if (isWithinSkipped(el, skipSet, root)) continue

    const sig = coreSignature(el)
    const existing = bySig.get(sig)
    if (existing) {
      existing.push(el)
    } else {
      bySig.set(sig, [el])
    }

    for (const child of Array.from(el.children)) {
      stack.push(child)
    }
  }

  const candidates: RecordCandidate[] = []

  for (const [sig, rawMembers] of bySig) {
    if (rawMembers.length < minRecords) continue

    // Ancestor-collapse: when a group contains both an ancestor and its
    // descendants, keep only the DEEPEST (most specific) elements. An element A
    // is ancestral to B when B.compareDocumentPosition(A) & DOCUMENT_POSITION_CONTAINS.
    // This prevents grid-root (which contains rows) from joining the same
    // candidate group as the rows themselves when they share a coreSignature.
    const memberSet = new Set(rawMembers)
    const collapsed: Element[] = rawMembers.filter((el) => {
      // Keep el only if no other member is an ancestor of el
      let cur: Element | null = el.parentElement
      while (cur) {
        if (memberSet.has(cur)) return false // cur is an ancestor of el in group
        cur = cur.parentElement
      }
      return true
    })

    if (collapsed.length < minRecords) continue

    // Sort into document order using compareDocumentPosition so that
    // record[0] is the first element in the DOM (matches extraction expectations).
    const inOrder = collapsed.slice().sort((a, b) => {
      const rel = a.compareDocumentPosition(b)
      if (rel & Node.DOCUMENT_POSITION_FOLLOWING) return -1 // a before b
      if (rel & Node.DOCUMENT_POSITION_PRECEDING) return 1  // a after b
      return 0
    })

    const lca = lowestCommonAncestor(inOrder)

    // LCA-sanity guard: reject when LCA is document.body and members span
    // unrelated subtrees (large depth gap indicates disparate page sections).
    // Conservative threshold (>4) to avoid blocking legitimate cross-row grids
    // where all cards share the same DOM depth.
    if (lca.tagName === "BODY") {
      const depths = inOrder.map(domDepth)
      const minD = Math.min(...depths)
      const maxD = Math.max(...depths)
      if (maxD - minD > 4) {
        continue
      }
    }

    candidates.push(makeCandidate(lca, inOrder, sig))
  }

  return candidates
}

// ---------------------------------------------------------------------------
// Leaf-descent: selectFinestRepeatedUnit
// ---------------------------------------------------------------------------

/**
 * Returns true when a coreSignature represents a non-trivial (non-leaf) element.
 * A leaf element has an empty child-tag set: "SPAN|", "P|", "A|", "IMG|", etc.
 * Only non-leaf targets are valid descent targets for Rule (a) and Rule (b).
 *
 * This prevents "card→sub-field" false descent: a card DIV with 3 SPAN children
 * should NOT be dropped in favour of those leaf SPAN elements.
 */
function signatureIsNonLeaf(sig: string): boolean {
  const pipe = sig.indexOf("|")
  if (pipe === -1) return false
  return sig.slice(pipe + 1).trim().length > 0
}

/**
 * Replaces suppressSubsumedCandidates. Iterates to a fixpoint (capped at
 * DOM depth) applying two signature-based descent rules:
 *
 *   Rule (a): drop X in favor of Y when EACH of X's records contains
 *             ≥ MIN_RECORDS children whose coreSignature equals Y.signature,
 *             AND Y.signature is a non-leaf element (has element children).
 *             This collapses row-wrappers into the card-level candidate at
 *             any row count, without using Node.contains.
 *
 *   Rule (b): drop X in favor of Y when EACH of X's records has exactly one
 *             element child whose coreSignature equals Y.signature AND that
 *             child is the record's ONLY element child (pure single-child wrap),
 *             AND Y.signature is a non-leaf element.
 *             This unwraps col→card single-child wrappers.
 *
 * When neither rule relates two candidates, both are kept; the final score
 * sort + Lever C decide.
 */
function selectFinestRepeatedUnit(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  const MAX_ITER = 30 // safe upper bound for realistic DOM depths

  let current = candidates.slice()

  for (let iter = 0; iter < MAX_ITER; iter++) {
    const dropped = new Set<RecordCandidate>()

    for (let xi = 0; xi < current.length; xi++) {
      if (dropped.has(current[xi])) continue
      const x = current[xi]

      for (let yi = 0; yi < current.length; yi++) {
        if (xi === yi) continue
        if (dropped.has(current[yi])) continue
        const y = current[yi]

        // Only descend into non-leaf targets — leaf elements (SPAN|, P|, A|, IMG|)
        // are sub-fields, not card-level records worth preferring over X.
        if (!signatureIsNonLeaf(y.signature)) continue

        // Guard: Y must have the same record count as X for Rule (b), or more
        // records for Rule (a). Tracked below per-rule for clarity.

        // Rule (a): each of X's records contains ≥ MIN_RECORDS children with
        // coreSignature === Y.signature → X is a row-wrapper, Y is the finer unit.
        // Y must have strictly more records than X (row wrappers → cards multiplies count).
        if (y.records.length > x.records.length) {
          const ruleA = x.records.every((rec) => {
            let count = 0
            for (const child of Array.from(rec.children)) {
              if (coreSignature(child) === y.signature) count++
            }
            return count >= MIN_RECORDS
          })
          if (ruleA) {
            dropped.add(x)
            break
          }
        }

        // Rule (b): each of X's records has exactly one element child with
        // coreSignature === Y.signature → X is a single-child wrapper, unwrap it.
        // Y must have exactly the same count as X (one-to-one: col→card).
        if (y.records.length === x.records.length) {
          const ruleB = x.records.every((rec) => {
            const matching = Array.from(rec.children).filter(
              (child) => coreSignature(child) === y.signature
            )
            return matching.length === 1 && rec.children.length === 1
          })
          if (ruleB) {
            dropped.add(x)
            break
          }
        }
      }
    }

    if (dropped.size === 0) break // fixpoint reached
    current = current.filter((c) => !dropped.has(c))
  }

  return current
}

// ---------------------------------------------------------------------------
// Deduplication helper
// ---------------------------------------------------------------------------

/**
 * Deduplicates candidates by (container, signature) pair.
 * When two candidates have the same container + signature, keeps the one with
 * the higher record count (global walk may capture more members than per-parent).
 */
function dedupeByContainerAndSignature(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  const seen = new Map<string, RecordCandidate>()

  for (const c of candidates) {
    // Use a combination of signature + container identity as the key
    // Since Elements are objects we use their outerHTML prefix as a proxy;
    // a safer approach is to track by container reference directly.
    const existing = seen.get(c.signature)
    if (!existing || c.records.length > existing.records.length) {
      // Check if same container
      if (!existing || existing.container === c.container) {
        seen.set(c.signature, c)
      } else {
        // Different container — keep both by using a compound key
        const key = `${c.signature}@@${c.container.tagName}.${c.container.getAttribute("class") ?? ""}.${c.container.getAttribute("id") ?? ""}`
        const ex2 = seen.get(key)
        if (!ex2 || c.records.length > ex2.records.length) {
          seen.set(key, c)
        }
      }
    }
  }

  return Array.from(seen.values())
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

  // Global leaf-level pass: collect all elements sharing coreSignature
  // regardless of which parent they're under (cross-row, cross-column, etc.)
  const globalCandidates = collectGlobalSignatureCandidates(root, skipSet, minRecords)

  // Combine per-parent walk results with global cross-parent results
  const combined = dedupeByContainerAndSignature([...candidates, ...globalCandidates])

  // Leaf-descent: drop coarser candidates (row-wrappers, col-wrappers) in
  // favor of the finest repeated unit (individual cards)
  const finest = selectFinestRepeatedUnit(combined)

  return finest.sort((a, b) => b.score - a.score)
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
