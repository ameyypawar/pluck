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
