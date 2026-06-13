/**
 * Core record-detection algorithm.
 *
 * Walks the DOM tree, groups siblings by tag signature, filters noise, and
 * scores each candidate group. Returns results sorted by score descending.
 *
 * No mutations to the DOM. No network calls. No side effects.
 */

import { DETECTION_CONFIG, HARVEST_CONFIG } from "~src/constants/config"

import { isWithinSkipped, prefilter } from "./dom-prefilter"
import { compositeScore, fieldRichness, hasBackgroundImage } from "./score-signals"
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

// ---------------------------------------------------------------------------
// Tolerant global clustering helpers
// ---------------------------------------------------------------------------

/** Jaccard similarity over two tag-name Sets: |intersection| / |union|. */
function jaccardTagSets(a: Set<string>, b: Set<string>): number {
  let intersection = 0
  for (const tag of a) {
    if (b.has(tag)) intersection++
  }
  const union = new Set([...a, ...b]).size
  if (union === 0) return 1
  return intersection / union
}

/**
 * Sorts elements into document order using compareDocumentPosition.
 * record[0] will be the first element in the DOM.
 */
function sortDocumentOrder(els: Element[]): Element[] {
  return els.slice().sort((a, b) => {
    const rel = a.compareDocumentPosition(b)
    if (rel & Node.DOCUMENT_POSITION_FOLLOWING) return -1 // a before b
    if (rel & Node.DOCUMENT_POSITION_PRECEDING) return 1  // a after b
    return 0
  })
}

/**
 * Given a set of elements and a candidate LCA, splits the set into independent
 * regional sub-groups based on which immediate child of the LCA each element
 * falls under. Returns sub-groups that each have ≥ minRecords members.
 *
 * Used for region-coherence: when the LCA is too high (main/body) and the
 * elements actually span two distinct grid containers under it, we emit them
 * as separate per-region candidates instead of one merged blob.
 */
function splitByRegion(
  members: Element[],
  lca: Element,
  minRecords: number
): Element[][] {
  // Map each member to its sub-root under LCA (the ancestor whose parent is LCA)
  const subRootMap = new Map<Element, Element[]>()

  for (const el of members) {
    // Walk up from el to find the direct child of LCA
    let cur: Element | null = el
    let subRoot: Element = el
    while (cur && cur.parentElement !== lca) {
      subRoot = cur
      cur = cur.parentElement
    }
    if (!cur) continue // el is not a descendant of lca
    if (cur.parentElement === lca) {
      subRoot = cur
    }
    const existing = subRootMap.get(subRoot)
    if (existing) {
      existing.push(el)
    } else {
      subRootMap.set(subRoot, [el])
    }
  }

  const groups: Element[][] = []
  for (const group of subRootMap.values()) {
    if (group.length >= minRecords) {
      groups.push(group)
    }
  }
  return groups
}

/**
 * Walks every non-skipped element under `root`; uses TOLERANT Jaccard-based
 * clustering over child-tag SETS (not exact coreSignature) to group elements
 * that share the same structural "shape" even with optional children varying.
 *
 * Cluster key: `tagName|sorted(intersection-of-all-member-tag-sets)` (the
 * "core" signature: tags present in ALL cluster members).
 *
 * Drops clusters smaller than minRecords.
 *
 * Region coherence: when a cluster's LCA contains ≥2 independent sub-container
 * subtrees that each hold ≥ minRecords cluster members, the cluster is split
 * into per-region candidates — preventing two unrelated same-structure grids
 * from cross-merging into a single blob.
 *
 * Also ensures an anchor (`A|*`) cluster is suppressed when a richer enclosing
 * card-level candidate already captures the same elements.
 */
function collectGlobalSignatureCandidates(
  root: Element,
  skipSet: Set<Element>,
  minRecords: number
): RecordCandidate[] {
  // Collect all non-skipped elements in document order (iterative walk)
  const allElements: Element[] = []
  const stack: Element[] = [root]
  while (stack.length > 0) {
    const el = stack.pop()!
    if (isWithinSkipped(el, skipSet, root)) continue
    allElements.push(el)
    // Push children in reverse order so first child is processed first
    for (let i = el.children.length - 1; i >= 0; i--) {
      stack.push(el.children[i] as Element)
    }
  }

  // Pre-compute child-tag sets for each element
  const tagSetCache = new Map<Element, Set<string>>()
  for (const el of allElements) {
    tagSetCache.set(el, childTagMultiset(el))
  }

  // Group by own tagName first (elements of different tags can't cluster together)
  const byTagName = new Map<string, Element[]>()
  for (const el of allElements) {
    const tag = el.tagName
    const existing = byTagName.get(tag)
    if (existing) {
      existing.push(el)
    } else {
      byTagName.set(tag, [el])
    }
  }

  const candidates: RecordCandidate[] = []

  for (const [tagName, tagMembers] of byTagName) {
    // Greedy clustering within elements sharing the same tagName
    // Seed: first ungrouped; extend by Jaccard >= TOLERANT_JACCARD vs seed
    const assigned = new Uint8Array(tagMembers.length)
    const clusters: Array<{ members: Element[]; tagSets: Set<string>[] }> = []

    for (let i = 0; i < tagMembers.length; i++) {
      if (assigned[i]) continue

      const seedSet = tagSetCache.get(tagMembers[i])!
      const cluster = {
        members: [tagMembers[i]],
        tagSets: [seedSet]
      }
      assigned[i] = 1

      for (let j = i + 1; j < tagMembers.length; j++) {
        if (assigned[j]) continue
        const candSet = tagSetCache.get(tagMembers[j])!
        if (jaccardTagSets(seedSet, candSet) >= TOLERANT_JACCARD) {
          cluster.members.push(tagMembers[j])
          cluster.tagSets.push(candSet)
          assigned[j] = 1
        }
      }

      clusters.push(cluster)
    }

    for (const cluster of clusters) {
      if (cluster.members.length < minRecords) continue

      // Core signature = tagName|sorted intersection of all member tag-sets
      const coreSet = cluster.tagSets.reduce<Set<string>>((acc, s) => {
        for (const tag of Array.from(acc)) {
          if (!s.has(tag)) acc.delete(tag)
        }
        return acc
      }, new Set(cluster.tagSets[0]))
      const coreSig = `${tagName}|${Array.from(coreSet).sort().join(",")}`

      // Ancestor-collapse: keep only deepest (most specific) elements
      const memberSet = new Set(cluster.members)
      const collapsed = cluster.members.filter((el) => {
        let cur: Element | null = el.parentElement
        while (cur) {
          if (memberSet.has(cur)) return false
          cur = cur.parentElement
        }
        return true
      })

      if (collapsed.length < minRecords) continue

      const inOrder = sortDocumentOrder(collapsed)
      const lca = lowestCommonAncestor(inOrder)

      // Region coherence: split the cluster into per-region candidates when:
      //   1. The LCA is a page-structural container (BODY, HTML, MAIN, SECTION,
      //      or ARTICLE) — indicating the cluster members span genuinely
      //      independent grids rather than rows within one grid.
      //   2. AND there are ≥2 independent sub-regions each with ≥ minRecords.
      //
      // This prevents two unrelated same-structure grids under a shared ancestor
      // (e.g. two grids under <main>) from cross-merging into one blob.
      //
      // It does NOT split when the LCA is a generic container like <div> (grid
      // wrappers), <ul>/<ol> (list wrappers), etc. — in those cases the sub-roots
      // (e.g. div.row) are row-wrappers of ONE grid and must unify into one candidate.
      const PAGE_LEVEL_TAGS = new Set(["BODY", "HTML", "MAIN", "SECTION", "ARTICLE"])
      const lcaIsPageLevel = PAGE_LEVEL_TAGS.has(lca.tagName)

      const regions = lcaIsPageLevel ? splitByRegion(inOrder, lca, minRecords) : []
      const shouldSplit = lcaIsPageLevel && regions.length >= 2

      if (shouldSplit) {
        // Emit separate per-region candidates
        for (const regionMembers of regions) {
          const regionOrdered = sortDocumentOrder(regionMembers)
          const regionLca = lowestCommonAncestor(regionOrdered)
          candidates.push(makeCandidate(regionLca, regionOrdered, coreSig))
        }
      } else {
        // LCA-sanity guard: reject when LCA is document.body and members span
        // unrelated subtrees (large depth gap indicates disparate page sections).
        if (lca.tagName === "BODY") {
          const depths = inOrder.map(domDepth)
          const minD = Math.min(...depths)
          const maxD = Math.max(...depths)
          if (maxD - minD > 4) {
            continue
          }
        }

        candidates.push(makeCandidate(lca, inOrder, coreSig))
      }
    }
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
 * Extracts the child-tag SET from a candidate signature string.
 *
 * Signature format: "TAGNAME|CHILD1,CHILD2,..." where the child list is the
 * sorted intersection of all member child-tag sets.
 *
 * Returns an empty set for leaf signatures like "SPAN|" or "IMG|".
 */
function signatureToTagSet(sig: string): Set<string> {
  const pipe = sig.indexOf("|")
  if (pipe === -1) return new Set()
  const childPart = sig.slice(pipe + 1).trim()
  if (!childPart) return new Set()
  return new Set(childPart.split(",").filter(Boolean))
}

/**
 * Replaces suppressSubsumedCandidates. Iterates to a fixpoint (capped at
 * DOM depth) applying two signature-based descent rules:
 *
 *   Rule (a): drop X in favor of Y when EACH of X's records contains
 *             ≥ MIN_RECORDS children whose child-tag SET is Jaccard-similar to
 *             Y's expected tag set (Jaccard ≥ TOLERANT_JACCARD), AND Y.signature
 *             is a non-leaf element (has element children).
 *             This collapses row-wrappers into the card-level candidate at
 *             any row count, even when cards have variable optional children.
 *
 *             Richness gate: only descend when Y's fieldRichness is at least
 *             60% of X's fieldRichness, preventing over-descent into thumbnail
 *             strips / swatch tiles while allowing row→card descent (rows
 *             inherit similar richness from their card descendants).
 *
 *   Rule (b): drop X in favor of Y when EACH of X's records has exactly one
 *             element child whose coreSignature equals Y.signature AND that
 *             child is the record's ONLY element child (pure single-child wrap),
 *             AND Y.signature is a non-leaf element.
 *             This unwraps col→card single-child wrappers.
 *
 * When neither rule relates two candidates, both are kept; the final score
 * sort decides.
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

        // Extract Y's expected child-tag set for tolerant child matching
        const yTagSet = signatureToTagSet(y.signature)

        // Guard: Y must have the same record count as X for Rule (b), or more
        // records for Rule (a). Tracked below per-rule for clarity.

        // Rule (a): each of X's records contains ≥ MIN_RECORDS children whose
        // child-tag SET is Jaccard-similar to Y's expected tag set.
        // Uses TOLERANT matching to handle variable-optional-children cards where
        // coreSignature varies but structural shape is the same.
        // Y must have strictly more records than X (row wrappers → cards multiplies count).
        //
        // Richness gate: Y must be competitively rich relative to X. When X is
        // already the natural record level (e.g. an <li> with a title link) and Y
        // is a data-poor sub-element (e.g. a thumbnail tile), fieldRichness(Y) will
        // be substantially lower than fieldRichness(X). We only descend when Y's
        // richness is at least 60% of X's richness, preventing over-descent into
        // thumbnail strips / swatch tiles while still allowing row→card descent
        // (where both row and card inherit similar richness from their content).
        if (y.records.length > x.records.length) {
          const ruleA = x.records.every((rec) => {
            let count = 0
            for (const child of Array.from(rec.children)) {
              const childSet = childTagMultiset(child)
              // Exact coreSignature match OR tolerant Jaccard match on tag sets
              if (
                coreSignature(child) === y.signature ||
                (yTagSet.size > 0 && jaccardTagSets(childSet, yTagSet) >= TOLERANT_JACCARD)
              ) {
                count++
              }
            }
            return count >= MIN_RECORDS
          })
          if (ruleA) {
            // Richness gate: only descend if Y is rich enough relative to X.
            const yRichness = fieldRichness(y.records)
            const xRichness = fieldRichness(x.records)
            // Allow descent when Y is at least 60% as rich as X, or when X is
            // extremely data-poor (a pure structural wrapper with near-zero richness).
            const richnessOk = xRichness < 0.1 || yRichness >= xRichness * 0.6
            if (richnessOk) {
              dropped.add(x)
              break
            }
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
 * Deduplicates candidates by (container-object-identity, signature) pair.
 *
 * Only merges two candidates when they share BOTH the same container element
 * object AND the same signature. In that case, keeps the one with more records.
 *
 * Candidates with the same signature but different containers are always kept
 * separately — this is correct when two grids produce matching candidates (e.g.
 * the region-split from Case C) and both must appear in the result.
 */
function dedupeByContainerAndSignature(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  // Key: (container object, signature) pair using a WeakMap for container identity
  // Since WeakMap requires object keys, we use a two-level approach:
  //   containerMap: container → Map<signature, RecordCandidate>
  const containerMap = new WeakMap<Element, Map<string, RecordCandidate>>()
  const result: RecordCandidate[] = []

  for (const c of candidates) {
    let sigMap = containerMap.get(c.container)
    if (!sigMap) {
      sigMap = new Map()
      containerMap.set(c.container, sigMap)
    }
    const existing = sigMap.get(c.signature)
    if (!existing) {
      sigMap.set(c.signature, c)
      result.push(c)
    } else if (c.records.length > existing.records.length) {
      // Same container + same signature: keep the one with more records
      sigMap.set(c.signature, c)
      // Replace in result array
      const idx = result.indexOf(existing)
      if (idx !== -1) result[idx] = c
    }
    // else: existing has same or more records → keep existing, skip c
  }

  return result
}

// ---------------------------------------------------------------------------
// Marker-based sub-cluster enumeration (Fix C)
// ---------------------------------------------------------------------------

/**
 * Additional generic non-positional data-* attributes (beyond STABLE_ID_ATTRS)
 * that can identify list item type in mixed sibling groups — e.g.
 * data-component-type distinguishes search-result items from ad/banner items
 * in a mixed container. Not used for record identity (fingerprinting) — only
 * for sub-cluster enumeration.
 */
const EXTRA_SUBCLUSTER_ATTRS = ["data-component-type"] as const

/**
 * Groups the direct children of `parent` into sub-clusters based on shared
 * stable structural markers — non-positional data-* attributes or ARIA roles
 * that appear on a consistent sub-group of siblings.
 *
 * This handles the case where a container has N mixed direct children (some
 * genuine list items, some banners/ads/widgets) with a trivial/generic
 * signature (e.g. DIV|DIV), and the genuine items all share a stable marker
 * attribute while the non-items do not.
 *
 * Attributes checked:
 *   1. STABLE_ID_ATTRS from HARVEST_CONFIG — generic product/item identifiers
 *      (data-id, data-sku, data-product-id, data-uuid, data-itemid, …).
 *   2. EXTRA_SUBCLUSTER_ATTRS — additional type-discriminating attributes
 *      (data-component-type).
 *   3. role=listitem combined with any stable identity attribute — identifies
 *      search result rows interleaved with banners in a mixed container.
 *
 * Only sub-clusters where ≥ minRecords siblings share the marker AND the
 * sub-cluster is strictly smaller than the full sibling set are returned.
 * When ALL siblings share a marker, the normal signature grouping already
 * handles them and no sub-cluster is needed.
 *
 * Returns a Map keyed by a marker-derived signature string.
 */
export function groupSiblingsByMarker(
  parent: Element,
  minRecords: number
): Map<string, Element[]> {
  const children = Array.from(parent.children)
  if (children.length < minRecords) return new Map()

  const result = new Map<string, Element[]>()

  // All identity + type-discriminating attributes to check
  const allMarkerAttrs: string[] = [
    ...HARVEST_CONFIG.STABLE_ID_ATTRS,
    ...EXTRA_SUBCLUSTER_ATTRS
  ]

  // Strategy 1: sub-cluster by non-positional data-* attribute PRESENCE
  for (const attr of allMarkerAttrs) {
    const withAttr = children.filter((el) => {
      const val = el.getAttribute(attr)
      return val !== null && val.trim() !== ""
    })
    if (withAttr.length >= minRecords && withAttr.length < children.length) {
      const sig = `[${attr}]`
      if (!result.has(sig) || result.get(sig)!.length < withAttr.length) {
        result.set(sig, withAttr)
      }
    }
  }

  // Strategy 2: sub-cluster by role=listitem combined with a non-empty
  // identity data-* attribute — identifies search result rows in mixed containers.
  const listitems = children.filter((el) => {
    if (el.getAttribute("role") !== "listitem") return false
    return HARVEST_CONFIG.STABLE_ID_ATTRS.some((attr) => {
      const val = el.getAttribute(attr)
      return val !== null && val.trim() !== ""
    })
  })
  if (listitems.length >= minRecords && listitems.length < children.length) {
    const sig = "[role=listitem+data-id]"
    if (!result.has(sig) || result.get(sig)!.length < listitems.length) {
      result.set(sig, listitems)
    }
  }

  return result
}

// ---------------------------------------------------------------------------
// Image-presence outlier pruning
// ---------------------------------------------------------------------------

/**
 * Fraction of records in a candidate that must have images before the
 * image-absence check is applied to outliers. At 0.8, the rule only fires
 * when 80%+ of the candidate has images — meaning image-presence is a
 * structural characteristic of the group, not incidental.
 */
const IMAGE_MAJORITY_THRESHOLD = 0.8

/**
 * Prunes records from each candidate that lack an image when the vast majority
 * of the candidate's other records DO have images.
 *
 * Motivation: the global cross-parent clustering pass groups elements by
 * structural signature (child-tag Jaccard similarity), occasionally pulling in
 * page-chrome elements (footer language selectors, nav rows, etc.) that happen
 * to have the same tag-child structure as product cards but lack the product
 * image. This step removes those structural-but-data-poor outliers.
 *
 * A record is pruned from its candidate when:
 *   1. ≥ IMAGE_MAJORITY_THRESHOLD (80%) of the candidate's records have an
 *      image — either an `<img>` element descendant OR a CSS background-image
 *      (inline style or computed) — confirming images are a structural feature.
 *   2. The record itself has NO image (no `<img>` and no background-image).
 *   3. After pruning, the candidate still has ≥ MIN_RECORDS valid records.
 *
 * Image detection uses the same logic as fieldRichness and hasBackgroundImage:
 * checks for `<img>` elements AND for CSS background-image (inline style or
 * computed getComputedStyle). This correctly handles product cards that use a
 * background-image div instead of an `<img>` element (row-chunked-grid pattern).
 *
 * Guard: only images are checked (not links) so text-only lists (job boards,
 * news feeds) are completely unaffected — none of their records have images,
 * so IMAGE_MAJORITY_THRESHOLD is never reached and no pruning occurs.
 *
 * This is a generic rule: it operates on structural data-bearing homogeneity,
 * not on any vendor-specific class name or attribute.
 */

/** Returns true when `record` contains any image signal — <img> or background-image. */
function recordHasImage(record: Element): boolean {
  // Direct <img> descendant
  if (record.querySelector("img") !== null) return true
  // Inline or computed background-image on the record itself
  if (hasBackgroundImage(record)) return true
  // background-image on any descendant element
  return Array.from(record.querySelectorAll("*")).some(hasBackgroundImage)
}

function pruneOutlierRecords(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  return candidates.map((cand) => {
    const recs = cand.records
    if (recs.length < MIN_RECORDS) return cand

    // Count how many records have images (using the same logic as fieldRichness)
    const withImage = recs.filter(recordHasImage)
    const imageFraction = withImage.length / recs.length

    // Only apply pruning when images are a structural majority feature
    if (imageFraction < IMAGE_MAJORITY_THRESHOLD) return cand

    // Filter out records that lack images
    const pruned = recs.filter(recordHasImage)

    // Guard: pruned set must still meet minimum threshold
    if (pruned.length < MIN_RECORDS) return cand

    // Rebuild the candidate with pruned records (re-score will happen later)
    return {
      ...cand,
      records: pruned,
      score: 0 // will be re-scored after pruning
    }
  }).map((cand) => {
    // Re-score candidates whose records changed (score was zeroed above)
    if (cand.score === 0 && cand.records.length > 0) {
      return {
        ...cand,
        score: scoreCandidate(cand.container, cand.records)
      }
    }
    return cand
  })
}

// ---------------------------------------------------------------------------
// Containment suppression (wrapper-row removal)
// ---------------------------------------------------------------------------

/**
 * Minimum ratio Y.count / X.count required to trigger containment suppression.
 *
 * Must be > 3 to avoid suppressing legitimate record-level candidates X whose
 * records each contain 3 sub-tiles (gallery/thumbnail strip pattern — ADVERSARIAL E).
 * At 4, the gallery case (5 records × 3 tiles = 15; 15/5 = 3) is safe, while
 * the HN wrapper case (3 outer rows vs 30 story rows; 30/3 = 10) triggers.
 */
const CONTAINMENT_WRAPPER_RATIO = 4

/**
 * Removes candidates that are structural wrappers around a larger, richer
 * candidate — the "outer chrome rows" problem.
 *
 * HN and similar table-based pages produce a small set of large TR|TD rows
 * that each wrap the entire content section. These "wrapper rows" form a valid
 * candidate group (e.g. 3 rows: nav-header, bigbox, footer) but are not the
 * genuine repeated unit. The actual list (e.g. 30 story rows) is nested inside
 * one of those wrapper rows. Scoring favours the wrapper because its records
 * average hundreds of descendants (avgDescendantLogSize is large) even though
 * logCount(3) is small.
 *
 * Suppression rule: drop candidate X (the wrapper set) when a candidate Y
 * (the genuine list) satisfies ALL of:
 *   1. Y.count >= CONTAINMENT_WRAPPER_RATIO × X.count (Y has many more records)
 *   2. Every record in Y is a strict descendant of at least one record in X
 *      (X's records collectively enclose all of Y's records)
 *   3. Y.count >= MIN_RECORDS (Y is a real candidate, not noise)
 *   4. At least one of X's records contains ≥ 50% of Y's records — confirming
 *      that X contains a genuine "bigbox" wrapper, not just incidental ancestry
 *
 * The guard in (4) ensures that a set of sibling records that each independently
 * own a sub-list does NOT trigger suppression (e.g. two independent sections each
 * containing some items — neither section wraps a majority of the other's items).
 *
 * This is a STRUCTURAL fix, independent of richness thresholds. It works on
 * HN front, HN show, and HN jobs identically (all use the same table structure).
 */
function suppressWrapperCandidates(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  const toSuppress = new Set<RecordCandidate>()

  for (const x of candidates) {
    if (toSuppress.has(x)) continue

    for (const y of candidates) {
      if (y === x) continue
      if (toSuppress.has(y)) continue

      // Rule 1: Y must have substantially more records than X
      if (y.records.length < CONTAINMENT_WRAPPER_RATIO * x.records.length) continue

      // Rule 3: Y must meet minimum record threshold
      if (y.records.length < MIN_RECORDS) continue

      // Rule 2: every Y-record must be a descendant of some X-record
      const xSet = x.records
      const allYDescended = y.records.every((yRec) => {
        // Walk yRec's ancestors to see if any are in xSet
        let cur: Element | null = yRec.parentElement
        while (cur !== null) {
          for (const xRec of xSet) {
            if (cur === xRec) return true
          }
          cur = cur.parentElement
        }
        return false
      })
      if (!allYDescended) continue

      // Rule 4: at least one X-record must contain ≥ 50% of Y's records
      // (confirms there is a genuine "bigbox"-style wrapper in X's record set)
      const halfY = y.records.length * 0.5
      const hasBigbox = xSet.some((xRec) => {
        let count = 0
        for (const yRec of y.records) {
          let cur: Element | null = yRec.parentElement
          while (cur !== null) {
            if (cur === xRec) {
              count++
              break
            }
            cur = cur.parentElement
          }
          if (count >= halfY) return true
        }
        return count >= halfY
      })
      if (!hasBigbox) continue

      // All rules satisfied: X is a wrapper around Y — suppress X
      toSuppress.add(x)
      break
    }
  }

  return candidates.filter((c) => !toSuppress.has(c))
}

// ---------------------------------------------------------------------------
// Anchor-level suppression
// ---------------------------------------------------------------------------

/**
 * Removes candidates whose records are all bare `<A>` elements when a richer
 * non-A candidate exists that CONTAINS those `<a>` elements as descendants.
 *
 * The root cause: the global pass groups inner product-link `<a>` elements from
 * multiple row-wrappers into a cross-row A|IMG,SPAN cluster. Because
 * avgLinkDensity() only checks *descendant* links (not the element itself),
 * bare `<a>` records score as if they have 0 link density — making them look
 * like product cards. This suppression step removes such anchor clusters when
 * an enclosing richer candidate (e.g. the DIV cards) is present.
 *
 * A candidate is suppressed when:
 *   1. ALL of its records have tagName === "A".
 *   2. At least one other candidate has the same record count AND each of its
 *      records contains (as a descendant) one of the A candidate's records.
 *
 * This preserves legitimate <a>-record candidates (e.g. a flat list of links
 * with no enclosing card wrapper) by only suppressing when a richer enclosing
 * candidate exists.
 */
function suppressBareAnchorCandidates(
  candidates: RecordCandidate[]
): RecordCandidate[] {
  const toSuppress = new Set<RecordCandidate>()

  for (const anchorCand of candidates) {
    // Only consider candidates whose records are ALL <A> elements
    if (!anchorCand.records.every((r) => r.tagName === "A")) continue

    const anchorSet = new Set(anchorCand.records)

    // Look for any other candidate with a richer enclosing structure
    for (const enclosingCand of candidates) {
      if (enclosingCand === anchorCand) continue
      // Enclosing candidate must have the same record count
      if (enclosingCand.records.length !== anchorCand.records.length) continue
      // Records must not be <A> themselves (must be richer enclosers)
      if (enclosingCand.records.some((r) => r.tagName === "A")) continue

      // Check: each enclosing record contains at least one of the anchor's <a>s
      const allEnclosed = enclosingCand.records.every((encRec) => {
        // The enclosing record should contain one of the anchor's <a> elements
        for (const a of anchorSet) {
          // Check if encRec is an ancestor of a
          let cur: Element | null = a.parentElement
          while (cur) {
            if (cur === encRec) return true
            cur = cur.parentElement
          }
        }
        return false
      })

      if (allEnclosed) {
        toSuppress.add(anchorCand)
        break
      }
    }
  }

  return candidates.filter((c) => !toSuppress.has(c))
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

    // Fix C: marker-based sub-cluster enumeration.
    // When a sibling group has a trivial/generic signature (e.g. DIV|DIV) that
    // includes both genuine list items and interleaved banners/widgets, enumerate
    // the sub-cluster of siblings that share a stable structural marker (non-
    // positional data-* attribute or role=listitem+id). The scorer already favours
    // the more homogeneous sub-cluster; this step ensures it IS a candidate.
    //
    // Signature: use the structural tag-signature of the first member COMBINED
    // WITH the marker key to produce a unique candidate signature that avoids
    // being collapsed by dedupeByContainerAndSignature into the larger blob
    // (which shares the same container and the same base tag-signature).
    if (!skipSet.has(el)) {
      const markerGroups = groupSiblingsByMarker(el, minRecords)
      for (const [markerKey, markerMembers] of markerGroups) {
        if (markerMembers.some((m) => isWithinSkipped(m, skipSet, root))) continue
        const baseSig = markerMembers[0]
          ? `${markerMembers[0].tagName}|${Array.from(childTagMultiset(markerMembers[0])).sort().join(",")}`
          : markerKey
        // Append marker key to ensure this candidate is not deduped into the
        // full-sibling candidate that shares the same container and base signature.
        const markerSig = `${baseSig}${markerKey}`
        candidates.push(makeCandidate(el, markerMembers, markerSig))
      }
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

  // Image-presence outlier pruning: remove records that lack images when the
  // vast majority of the candidate's records have images. Handles the case
  // where the global clustering pull-in a page-chrome element (e.g. a footer
  // language selector) that shares the same structural signature as product
  // cards but has no product image. Must run before containment suppression
  // and rescoring so the cleaner record sets are used downstream.
  const pruned = pruneOutlierRecords(combined)

  // Containment suppression: drop candidates whose records are structural
  // wrappers around a larger, richer candidate (the "outer chrome rows" problem).
  // Must run BEFORE anchor suppression and leaf-descent because it operates on
  // the full candidate set — its output feeds both subsequent steps.
  const withoutWrappers = suppressWrapperCandidates(pruned)

  // Anchor-level suppression: remove candidates whose records are all bare <A>
  // elements when a richer non-A candidate exists that contains those same <a>
  // tags as descendants. A bare-<a> cluster arises when the global pass groups
  // inner product links across row-wrappers; we want the enclosing card (DIV/LI)
  // to be preferred over the inner anchor. This prevents link-density mis-scoring
  // (anchor records have 0 self-link-density because querySelectorAll skips self)
  // from accidentally elevating a structurally inferior candidate.
  const withoutBareAnchors = suppressBareAnchorCandidates(withoutWrappers)

  // Leaf-descent: drop coarser candidates (row-wrappers, col-wrappers) in
  // favor of the finest repeated unit (individual cards)
  const finest = selectFinestRepeatedUnit(withoutBareAnchors)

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
