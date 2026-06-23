/**
 * Pure DOM-signature helpers used for grouping sibling elements.
 *
 * All functions are stateless and side-effect-free — safe to call from any
 * context and testable without a browser runtime (just happy-dom).
 */

/**
 * Returns a comma-joined string of the direct children's tag names.
 *
 * Example: `<li><img><span></li>` → `"IMG,SPAN"`
 */
export function childTagSignature(el: Element): string {
  return Array.from(el.children)
    .map((c) => c.tagName)
    .join(",")
}

/**
 * Returns a compound signature: the element's own tag name plus a pipe plus
 * the child-tag signature.
 *
 * Example: `<li><img><span></li>` → `"LI|IMG,SPAN"`
 */
export function tagSignature(el: Element): string {
  return `${el.tagName}|${childTagSignature(el)}`
}

/**
 * Groups the direct children of `parent` by their `tagSignature`.
 * Only groups with more than one sibling are included — lone children share no
 * pattern with anything else and are not useful as record candidates.
 *
 * Returns a Map keyed by signature string → array of matching child elements.
 */
export function groupSiblingsBySignature(
  parent: Element
): Map<string, Element[]> {
  const groups = new Map<string, Element[]>()

  for (const child of Array.from(parent.children)) {
    const sig = tagSignature(child)
    const existing = groups.get(sig)
    if (existing) {
      existing.push(child)
    } else {
      groups.set(sig, [child])
    }
  }

  // Remove singletons — they cannot form a list pattern
  for (const [sig, members] of groups) {
    if (members.length < 2) {
      groups.delete(sig)
    }
  }

  return groups
}

// ---------------------------------------------------------------------------
// Tolerant sibling grouping (Lever A)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Core signature (single source of truth for observer + detection)
// ---------------------------------------------------------------------------

/**
 * Returns the "core signature" of an element: its own tag name, a pipe, and
 * a sorted+deduped comma-joined list of its direct children's tag names.
 *
 * Format: `TAGNAME|CHILD1,CHILD2,...`  (children sorted A-Z, no duplicates)
 * Example: `<div><a><img><span><span></div>` → "DIV|A,IMG,SPAN"
 *
 * This is the canonical format used by the global clustering pass in
 * detect-records.ts (`coreSig`) AND by the MutationObserver in
 * list-detector.ts. Both must use this function so they match identically.
 *
 * Reuses `childTagMultiset` (de-duplicated Set) so the sort is over a Set
 * of unique tag names, giving a stable, insertion-order-independent result.
 */
export function coreSignatureOf(el: Element): string {
  const tags = Array.from(childTagMultiset(el)).sort().join(",")
  return `${el.tagName}|${tags}`
}

// ---------------------------------------------------------------------------
// Tolerant sibling grouping (Lever A)
// ---------------------------------------------------------------------------

/**
 * Returns a Set of the direct children's tag names (de-duplicated).
 * Used for Jaccard similarity over tag presence, not exact ordered sequence.
 *
 * Example: `<div><a><img><span><span></div>` → Set{"A","IMG","SPAN"}
 */
export function childTagMultiset(el: Element): Set<string> {
  const tags = new Set<string>()
  for (const child of Array.from(el.children)) {
    tags.add(child.tagName)
  }
  return tags
}

/**
 * Jaccard similarity over two tag-name Sets: |intersection| / |union|.
 */
function jaccardSets(a: Set<string>, b: Set<string>): number {
  let intersection = 0
  for (const tag of a) {
    if (b.has(tag)) intersection++
  }
  const union = new Set([...a, ...b]).size
  if (union === 0) return 1 // two empty sets are identical
  return intersection / union
}

/**
 * Returns the intersection of all tag-name Sets in `sets`.
 */
function intersectAllSets(sets: Set<string>[]): Set<string> {
  if (sets.length === 0) return new Set()
  const result = new Set(sets[0])
  for (let i = 1; i < sets.length; i++) {
    for (const tag of Array.from(result)) {
      if (!sets[i].has(tag)) {
        result.delete(tag)
      }
    }
  }
  return result
}

/**
 * Groups the direct children of `parent` using Jaccard set-similarity on
 * child-tag SETS rather than exact ordered sequences.
 *
 * Algorithm:
 *   1. Compute child-tag SET for each direct child.
 *   2. Greedily cluster: seed with first ungrouped child.
 *      Add subsequent children when:
 *        - same own `tagName` as the seed, AND
 *        - Jaccard(seed.tagSet, child.tagSet) ≥ jaccardThreshold
 *   3. Cluster key (signature) = `tagName|sorted(core-tag-intersection)` where
 *      core = tags present in ALL cluster members.
 *   4. Drop clusters with fewer than 2 members.
 *
 * This tolerates optional children (colour-swatch span, coupon span, etc.)
 * that differ across otherwise-identical siblings, while still rejecting
 * structurally different elements (e.g. DIV|BUTTON chips vs DIV|A,IMG cards).
 *
 * @param parent - Element whose direct children are grouped.
 * @param opts.jaccardThreshold - Minimum Jaccard similarity (default 0.6).
 */
export function groupSiblingsByTolerantSignature(
  parent: Element,
  opts: { jaccardThreshold?: number } = {}
): Map<string, Element[]> {
  const threshold = opts.jaccardThreshold ?? 0.6
  const children = Array.from(parent.children)

  // Pre-compute per-child tag sets
  const tagSets: Set<string>[] = children.map(childTagMultiset)

  const assigned = new Array<boolean>(children.length).fill(false)
  // clusters: array of [members, their tag sets]
  const clusters: Array<{ members: Element[]; tagSets: Set<string>[] }> = []

  for (let i = 0; i < children.length; i++) {
    if (assigned[i]) continue

    // Seed a new cluster with child i
    const seedTag = children[i].tagName
    const seedSet = tagSets[i]
    const cluster: { members: Element[]; tagSets: Set<string>[] } = {
      members: [children[i]],
      tagSets: [seedSet]
    }
    assigned[i] = true

    for (let j = i + 1; j < children.length; j++) {
      if (assigned[j]) continue
      if (children[j].tagName !== seedTag) continue
      if (jaccardSets(seedSet, tagSets[j]) >= threshold) {
        cluster.members.push(children[j])
        cluster.tagSets.push(tagSets[j])
        assigned[j] = true
      }
    }

    clusters.push(cluster)
  }

  const result = new Map<string, Element[]>()

  for (const cluster of clusters) {
    if (cluster.members.length < 2) continue

    // Core signature = tagName + "|" + sorted intersection of all child-tag sets
    const seedTag = cluster.members[0].tagName
    const core = intersectAllSets(cluster.tagSets)
    const coreSorted = Array.from(core).sort().join(",")
    const sig = `${seedTag}|${coreSorted}`

    result.set(sig, cluster.members)
  }

  return result
}
