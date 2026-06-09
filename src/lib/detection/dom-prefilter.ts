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

/**
 * Token set for ad detection.
 * Matched against individual tokens split from class/id values on [-_ ] boundaries.
 * This avoids false positives on substrings (e.g. "read-feed", "thread-list").
 */
const AD_TOKENS = new Set<string>([
  "ad",
  "ads",
  "adsbygoogle",
  "sponsored",
  "promo",
  "promotion"
])

/** Matches "advert" or "advertisement" exactly. */
const ADVERT_RE = /^advert(isement)?$/

/**
 * Returns true when `el` looks like an ad element, based on token inspection
 * of its `class` and `id` attributes.
 *
 * Algorithm:
 *   1. Split `class` attribute on whitespace into class tokens.
 *   2. For each class token, further split on `/[-_]/` into sub-tokens.
 *   3. Split `id` attribute on `/[-_]/` into id tokens.
 *   4. Match when ANY token/sub-token is an exact member of AD_TOKENS,
 *      OR matches ADVERT_RE (advert / advertisement).
 *
 * Must match: adsbygoogle / ad-slot / advert-block / sponsored-card / promo / id=ad-top
 * Must NOT match: lead-block / download-grid / breadcrumbs / thread-list /
 *                 read-feed / header / upload-panel
 */
export function isAdElement(el: Element): boolean {
  const cls = el.getAttribute("class") ?? ""
  const id = el.getAttribute("id") ?? ""

  // Tokenise class: split on whitespace, then split each token on [-_]
  const classTokens = cls.split(/\s+/).filter(Boolean)
  for (const token of classTokens) {
    const subTokens = token.split(/[-_]/)
    for (const sub of subTokens) {
      const lower = sub.toLowerCase()
      if (AD_TOKENS.has(lower) || ADVERT_RE.test(lower)) {
        return true
      }
    }
  }

  // Tokenise id on [-_]
  if (id) {
    const idTokens = id.split(/[-_]/)
    for (const token of idTokens) {
      const lower = token.toLowerCase()
      if (AD_TOKENS.has(lower) || ADVERT_RE.test(lower)) {
        return true
      }
    }
  }

  return false
}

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

  // Pass 1: structural chrome + literal adsbygoogle selector
  for (const selector of [...CHROME_SELECTORS, "ins.adsbygoogle"]) {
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

  // Pass 2: token-based ad detection over all elements
  try {
    const all = root.querySelectorAll("*")
    for (const el of Array.from(all)) {
      if (!skipSet.has(el) && isAdElement(el)) {
        skipSet.add(el)
      }
    }
  } catch {
    // Environment doesn't support querySelectorAll("*") — skip pass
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
