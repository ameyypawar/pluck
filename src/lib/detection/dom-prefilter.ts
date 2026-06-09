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
 * Whole-token ad class names (matched against a single whitespace-delimited
 * class token verbatim, lower-cased).
 *
 * These are EXACT single-token identifiers — hyphenated compound classes are
 * handled by AD_COMPOUND_PATTERNS below so that sub-token bleed-through onto
 * legitimate product classes (e.g. "promo-price", "sponsored-products") is
 * avoided.
 */
const AD_WHOLE_TOKENS = new Set<string>([
  "ad",
  "ads",
  "adsbygoogle",
  "sponsored",
  "promo",
  "promotion"
])

/**
 * Known compound ad-slot class/id tokens (exact, lower-cased).
 *
 * These are widely-used, generic ad-platform class patterns — not
 * vendor-specific product markup. They match only the exact compound token,
 * so "sponsored-card" matches but "sponsored-products" does not.
 */
const AD_COMPOUND_PATTERNS = new Set<string>([
  "ad-slot",
  "ad-unit",
  "ad-banner",
  "ad-block",
  "ad-container",
  "ad-wrapper",
  "ad-content",
  "ad-box",
  "advert-block",
  "advert-inner",
  "advert-banner",
  "advert-container",
  "advert-wrapper",
  "sponsored-card",
  "sponsored-slot",
  "sponsored-unit",
  "sponsored-banner",
  "sponsored-block",
  "sponsored-content",
  "sponsored-container",
  "promo-block",
  "promo-banner",
  "promo-slot",
  "promo-unit",
  "promo-card",
  "promo-container",
  "promo-panel"
])

/** Matches "advert" or "advertisement" exactly (as a whole class token or id sub-token). */
const ADVERT_RE = /^advert(isement)?$/

/**
 * Returns true when `el` looks like an ad element, based on token inspection
 * of its `class` and `id` attributes.
 *
 * Algorithm for class tokens:
 *   1. Split `class` attribute on whitespace into class tokens.
 *   2. Match when the whole class token (lowercased) is in AD_WHOLE_TOKENS,
 *      matches ADVERT_RE, OR is in AD_COMPOUND_PATTERNS.
 *   This avoids sub-token bleed-through onto legitimate product classes such
 *   as "promo-price", "sponsored-products", "product-ad-badge", "lead-ad-card".
 *
 * Algorithm for id tokens:
 *   1. Split `id` attribute on `/[-_]/` into sub-tokens (ids are more likely
 *      to use `ad` as a genuine prefix/suffix in a short utility token).
 *   2. Match when ANY sub-token is in AD_WHOLE_TOKENS or matches ADVERT_RE.
 *
 * Must match: adsbygoogle / ad-slot / advert-block / sponsored-card / promo / id=ad-top
 * Must NOT match: promo-price / sponsored-products / product-ad-badge / lead-ad-card /
 *                 lead-block / download-grid / breadcrumbs / thread-list /
 *                 read-feed / header / upload-panel
 */
export function isAdElement(el: Element): boolean {
  const cls = el.getAttribute("class") ?? ""
  const id = el.getAttribute("id") ?? ""

  // Tokenise class: split on whitespace only.
  // Match whole class token against AD_WHOLE_TOKENS, ADVERT_RE, or AD_COMPOUND_PATTERNS.
  // Do NOT sub-split on [-_]: that causes false positives on "promo-price" etc.
  const classTokens = cls.split(/\s+/).filter(Boolean)
  for (const token of classTokens) {
    const lower = token.toLowerCase()
    if (AD_WHOLE_TOKENS.has(lower) || ADVERT_RE.test(lower) || AD_COMPOUND_PATTERNS.has(lower)) {
      return true
    }
  }

  // Tokenise id on [-_] — ids are short utility strings where sub-tokens like
  // "ad" reliably indicate ad placement (e.g. id="ad-top", id="adsbygoogle").
  if (id) {
    const idTokens = id.split(/[-_]/)
    for (const token of idTokens) {
      const lower = token.toLowerCase()
      if (AD_WHOLE_TOKENS.has(lower) || ADVERT_RE.test(lower)) {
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
