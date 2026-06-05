/**
 * DOM pre-filter for the record-detection pipeline.
 *
 * Builds a skip-set of elements that should be excluded from record detection:
 * structural chrome (nav, footer, aside), invisible nodes, and common ad slots.
 *
 * IMPORTANT: this module is READ-ONLY with respect to the live DOM. It never
 * mutates, removes, or hides any node — it only returns a Set for callers to
 * consult.
 */

/** CSS selectors that identify structural chrome to skip. */
const CHROME_SELECTORS = [
  "script",
  "style",
  "noscript",
  "nav",
  "footer",
  "aside",
  "[role=navigation]",
  "[aria-hidden=true]"
]

/** CSS selectors that identify common ad containers to skip. */
const AD_SELECTORS = [
  "[id*=ad]",
  "[class*=ad-]",
  "[class*=advert]",
  "ins.adsbygoogle"
]

const ALL_SKIP_SELECTORS = [...CHROME_SELECTORS, ...AD_SELECTORS]

/**
 * Returns a Set of elements within `root` that the detection pipeline should
 * skip entirely. A candidate is skipped when it — or any of its ancestors up
 * to `root` — is present in the skip-set.
 *
 * Callers should check both the candidate element and its ancestors:
 *   `skipSet.has(el) || isAncestorInSet(el, skipSet, root)`
 *
 * The set intentionally contains the matched elements themselves (not their
 * parents), so callers can do a straightforward `has()` lookup after walking
 * up the ancestor chain.
 */
export function prefilter(root: Element): Set<Element> {
  const skipSet = new Set<Element>()

  for (const selector of ALL_SKIP_SELECTORS) {
    let matches: NodeListOf<Element>
    try {
      matches = root.querySelectorAll(selector)
    } catch {
      // Silently skip any selector that is not supported by the environment
      continue
    }
    for (const el of Array.from(matches)) {
      skipSet.add(el)
    }
  }

  return skipSet
}

/**
 * Returns true if `el` or any of its ancestors up to (not including) `root`
 * is present in `skipSet`.
 */
export function isWithinSkipped(
  el: Element,
  skipSet: Set<Element>,
  root: Element
): boolean {
  let current: Element | null = el
  while (current && current !== root) {
    if (skipSet.has(current)) return true
    current = current.parentElement
  }
  return false
}
