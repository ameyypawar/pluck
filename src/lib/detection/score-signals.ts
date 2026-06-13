/**
 * Pure scoring signal functions for the record-detection pipeline.
 *
 * Each function takes DOM elements and returns a numeric factor in a documented
 * range. No side effects, no mutations, no network calls.
 *
 * getComputedStyle is feature-detected and only called when available (safe in
 * happy-dom and other test environments that lack layout).
 */

import { CURRENCY_RE } from "~src/lib/extraction/classify-field"
import { SCORE_SIGNALS } from "~src/constants/config"

// ---------------------------------------------------------------------------
// Link-density signal (killer nav discriminator)
// ---------------------------------------------------------------------------

/**
 * Returns the average link density across `records`.
 *
 * Link density = (sum of textContent.length for all <a>, <button>,
 * [role=link], [role=button] descendants) / record.textContent.length.
 *
 * Nav/chip/menu items average ~1.0; product cards 0.3–0.6.
 */
export function avgLinkDensity(records: Element[]): number {
  if (records.length === 0) return 0

  let total = 0
  for (const record of records) {
    const recordText = record.textContent?.length ?? 0
    if (recordText === 0) {
      total += 1 // no text → treat as pure link (nav-like)
      continue
    }

    let linkTextLen = 0
    const interactive = record.querySelectorAll(
      'a, button, [role="link"], [role="button"]'
    )
    for (const el of Array.from(interactive)) {
      linkTextLen += el.textContent?.length ?? 0
    }

    total += Math.min(1, linkTextLen / recordText)
  }

  return total / records.length
}

// ---------------------------------------------------------------------------
// Field richness signal (strongest product vs nav discriminator)
// ---------------------------------------------------------------------------

/**
 * Rating phrase: "N.N out of N" / "N out of N" (stars context).
 * Used only inside fieldRichness — the definitive form is in classify-field.ts.
 */
const RATING_PHRASE_RE = /\d[\d.]*\s+out\s+of\s+\d/i

/** Star glyphs: ★☆✦✧⭐🌟 */
const STAR_GLYPH_RE = /[★☆✦✧⭐🌟]/

/**
 * Returns the average field richness across `records`.
 *
 * For each record, counts the distinct field types present from:
 *   1. image     — <img> element OR inline background-image in style attr
 *   2. price     — any leaf text matching CURRENCY_RE
 *   3. long-text — any leaf text longer than 30 chars
 *   4. rating    — "out of N" phrase or star glyph
 *   5. secondary — ≥2 distinct text leaves (means the record has more than one
 *                  text field, i.e. it is not a single-label chip)
 *
 * richness = distinctTypes / 5
 */
export function fieldRichness(records: Element[]): number {
  if (records.length === 0) return 0

  let totalRichness = 0

  for (const record of records) {
    let score = 0

    // 1. Image — <img> element, inline background-image style, or computed background-image
    if (
      record.querySelector("img") !== null ||
      hasBackgroundImage(record) ||
      Array.from(record.querySelectorAll("*")).some(hasBackgroundImage)
    ) {
      score++
    }

    // 2. Price (currency pattern anywhere in textContent)
    const fullText = record.textContent ?? ""
    if (CURRENCY_RE.test(fullText)) {
      score++
    }

    // 3. Long text (any single span/element with >30 chars visible text)
    let hasLongText = false
    const allElements = Array.from(record.querySelectorAll("*"))
    // Also check the record itself
    const checkNodes = [record, ...allElements]
    for (const el of checkNodes) {
      // Only direct-text-bearing nodes (skip pure containers)
      const directLen = directTextLen(el)
      if (directLen > 30) {
        hasLongText = true
        break
      }
    }
    if (!hasLongText && fullText.trim().length > 30) {
      hasLongText = true
    }
    if (hasLongText) score++

    // 4. Rating
    if (RATING_PHRASE_RE.test(fullText) || STAR_GLYPH_RE.test(fullText)) {
      score++
    }

    // 5. Secondary text (≥2 distinct non-empty text nodes/leaves)
    let distinctTextLeaves = 0
    const seenTexts = new Set<string>()
    for (const el of checkNodes) {
      const t = directTextLiteral(el)
      if (t && t.length > 0 && !seenTexts.has(t)) {
        seenTexts.add(t)
        distinctTextLeaves++
        if (distinctTextLeaves >= 2) {
          score++
          break
        }
      }
    }

    totalRichness += score / 5
  }

  return totalRichness / records.length
}

/** Returns length of concatenated direct text nodes of `el` (trimmed). */
function directTextLen(el: Element): number {
  let len = 0
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent?.trim() ?? ""
      len += t.length
    }
  }
  return len
}

/** Returns the concatenated direct text nodes of `el` (trimmed). */
function directTextLiteral(el: Element): string {
  let text = ""
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? ""
    }
  }
  return text.trim()
}

// ---------------------------------------------------------------------------
// Nav-demotion factor
// ---------------------------------------------------------------------------

/** Hard nav tag names — always factor 0. */
const NAV_HARD_TAGS = new Set(["NAV", "HEADER", "FOOTER", "ASIDE"])

/** Hard nav roles — factor NAV_HARD_FACTOR (near-zero). */
const NAV_HARD_ROLES = new Set([
  "navigation",
  "menu",
  "menubar",
  "tablist",
  "toolbar",
  "tab"
])

/**
 * Token-boundaried nav class/id pattern.
 * Matches only at token boundaries (start/end of string OR adjacent to [-_ ]).
 * Does NOT match "navy", "tablecell", "navigate", "tabulator" etc.
 *
 * Tokens: nav, menu, chip, tab, breadcrumb, pagination, filter, toolbar, carousel
 *
 * NOTE: "carousel" is a SOFT demotion token (not hard). The factor for a
 * class-only match is NAV_SOFT_FACTOR (0.1), but carousel gets a lighter
 * CAROUSEL_FACTOR (0.3). Both are handled in the composite, not here.
 */
const NAV_TOKEN_RE =
  /(^|[-_ ])(nav|menu|chip|breadcrumb|pagination|filter)([-_ ]|$)/i

/** Separate regex for "tab" to avoid matching "table", "tablet", etc. */
const TAB_TOKEN_RE = /(^|[-_ ])(tab)([-_ ]|$)/i

/** Carousel token (soft demotion — handled separately by maybeCarouselDemotion). */
const CAROUSEL_TOKEN_RE = /(^|[-_ ])(carousel|toolbar)([-_ ]|$)/i

// ---------------------------------------------------------------------------
// Data-bearing reward (image / link presence)
// ---------------------------------------------------------------------------

/**
 * Returns true when `el` carries a background-image — either via an inline
 * `style` attribute or via getComputedStyle (feature-detected, try/catch,
 * null-guarded — safe in happy-dom).
 *
 * Both code paths mirror the inline check already used in fieldRichness
 * (~line 88) and maybeCarouselDemotion (~line 364).
 */
export function hasBackgroundImage(el: Element): boolean {
  // Inline style check — always available, no layout required
  if (/background-image\s*:/i.test(el.getAttribute("style") ?? "")) {
    return true
  }

  // Computed style check — feature-detected, guarded
  if (typeof getComputedStyle === "function") {
    try {
      const style = getComputedStyle(el)
      if (style != null) {
        const bg = style.backgroundImage
        if (bg != null && bg !== "" && bg !== "none") {
          return true
        }
      }
    } catch {
      // Environment doesn't support getComputedStyle on this element — skip
    }
  }

  return false
}

/**
 * Returns a multiplicative data-bearing reward factor in [DATA_BEARING_MIN, 1].
 *
 * A record is "data-bearing" when it contains at least one of:
 *   - an <img> element (descendant)
 *   - a background-image (inline style or computed)
 *   - an <a> or [href] element (descendant querySelector — catches nested links)
 *
 * factor = DATA_BEARING_MIN + (1 - DATA_BEARING_MIN) × (bearing / total)
 *
 * Bounded to [DATA_BEARING_MIN, 1] — always positive, never zeroes out a candidate.
 * Pure text lists (no images/links) score the minimum; fully data-rich grids score 1.
 */
export function dataBearingReward(records: Element[]): number {
  if (records.length === 0) return 1

  const { DATA_BEARING_MIN } = SCORE_SIGNALS
  let bearingCount = 0

  for (const record of records) {
    const hasImg = record.querySelector("img") !== null
    const hasBgImg = hasBackgroundImage(record) ||
      Array.from(record.querySelectorAll("*")).some(hasBackgroundImage)
    // Use descendant querySelector for links — directory rows nest links in <h3>/<h2>
    const hasLink = record.querySelector("a, [href]") !== null

    if (hasImg || hasBgImg || hasLink) {
      bearingCount++
    }
  }

  const fraction = bearingCount / records.length
  return DATA_BEARING_MIN + (1 - DATA_BEARING_MIN) * fraction
}

/**
 * Returns a nav demotion factor for `container` and up to 3 ancestors.
 *
 *   - Hard tag (NAV/HEADER/FOOTER/ASIDE): returns 0
 *   - Hard role (navigation/menu/menubar/tablist/toolbar/tab): returns NAV_HARD_FACTOR (~0)
 *   - Any [role=tab] descendant: returns NAV_HARD_FACTOR
 *   - Class/id token match (not carousel/toolbar): returns NAV_SOFT_FACTOR (0.1)
 *   - No nav signals: returns 1
 *
 * Note: carousel/toolbar class-token demotions are returned via a separate
 * flag `hasCarouselToken` because carousel items need only a light demotion
 * that fieldRichness^2 can overcome. Callers handle carousel via
 * `maybeCarouselDemotion`.
 */
export interface NavDemotionResult {
  factor: number
  hasCarouselToken: boolean
}

export function navDemotionFactor(container: Element): NavDemotionResult {
  const { NAV_HARD_FACTOR, NAV_SOFT_FACTOR } = SCORE_SIGNALS

  // Check container + up to 3 ancestors
  let el: Element | null = container
  let hops = 0

  while (el !== null && hops <= 3) {
    // Hard tag check
    if (NAV_HARD_TAGS.has(el.tagName)) {
      return { factor: 0, hasCarouselToken: false }
    }

    // Role check
    const role = el.getAttribute("role")?.trim().toLowerCase() ?? ""
    if (NAV_HARD_ROLES.has(role)) {
      return { factor: NAV_HARD_FACTOR, hasCarouselToken: false }
    }

    // Descendant role=tab (only check the container itself, not ancestors)
    if (hops === 0) {
      const tabChild = el.querySelector('[role="tab"]')
      if (tabChild !== null) {
        return { factor: NAV_HARD_FACTOR, hasCarouselToken: false }
      }
    }

    el = el.parentElement
    hops++
  }

  // Class/id soft token check (container + up to 3 ancestors)
  el = container
  hops = 0
  let hasCarouselToken = false

  while (el !== null && hops <= 3) {
    const cls = (el.getAttribute("class") ?? "") + " " + (el.getAttribute("id") ?? "")

    if (NAV_TOKEN_RE.test(cls) || TAB_TOKEN_RE.test(cls)) {
      return { factor: NAV_SOFT_FACTOR, hasCarouselToken: false }
    }

    if (CAROUSEL_TOKEN_RE.test(cls)) {
      hasCarouselToken = true
    }

    el = el.parentElement
    hops++
  }

  return { factor: 1, hasCarouselToken }
}

// ---------------------------------------------------------------------------
// Short-label factor
// ---------------------------------------------------------------------------

/**
 * Returns 0.15 when the median record textContent length is below
 * SHORT_LABEL_LEN (20 chars), else 1. Chip labels average 8-12 chars;
 * product titles 60-120 chars.
 */
export function shortLabelFactor(records: Element[]): number {
  if (records.length === 0) return 1
  const { SHORT_LABEL_LEN, SHORT_LABEL_FACTOR } = SCORE_SIGNALS

  const lengths = records
    .map((r) => r.textContent?.trim().length ?? 0)
    .sort((a, b) => a - b)

  const mid = Math.floor(lengths.length / 2)
  const median =
    lengths.length % 2 === 0
      ? (lengths[mid - 1] + lengths[mid]) / 2
      : lengths[mid]

  return median < SHORT_LABEL_LEN ? SHORT_LABEL_FACTOR : 1
}

// ---------------------------------------------------------------------------
// Log-count signal
// ---------------------------------------------------------------------------

/**
 * Returns Math.log(n + 1). So 28 chips and 10 cards are closer together than
 * raw-count scoring would suggest (log(29) ≈ 3.37, log(11) ≈ 2.40).
 */
export function logCount(n: number): number {
  return Math.log(n + 1)
}

// ---------------------------------------------------------------------------
// Average descendant log-size
// ---------------------------------------------------------------------------

/**
 * Returns Math.log(min(avg(descendant element count per record), DESC_CAP) + 1).
 *
 * Chip records have ~2 descendants; product cards 20-50. Records that wrap
 * entire page sections (nav wrappers, bigbox containers) can have thousands of
 * descendants, earning an enormous multiplicative factor that overwhelms count
 * and richness signals. The cap saturates the reward at DESC_CAP (100)
 * descendants on average, eliminating the distortion from page-wrapping records
 * while leaving normal product cards (20-50 descendants) largely unaffected.
 *
 * log(100 + 1) ≈ 4.62 vs log(265 + 1) ≈ 5.58 — a ~20% reduction that, combined
 * with containment suppression, prevents outer chrome rows from outscoring the
 * genuine repeated unit.
 */
export function avgDescendantLogSize(records: Element[]): number {
  if (records.length === 0) return 0

  const DESC_CAP = 100

  let total = 0
  for (const record of records) {
    total += record.querySelectorAll("*").length
  }

  const avg = total / records.length
  return Math.log(Math.min(avg, DESC_CAP) + 1)
}

// ---------------------------------------------------------------------------
// Structural similarity (child-count variance reward)
// ---------------------------------------------------------------------------

/**
 * Returns a similarity score based on variance in child-element count.
 * Low variance (uniform structure) → near 1.0.
 * High variance → near 0.
 */
export function structuralSimilarity(records: Element[]): number {
  if (records.length === 0) return 0

  const counts = records.map((r) => r.children.length)
  const mean = counts.reduce((s, c) => s + c, 0) / counts.length
  const variance =
    counts.reduce((s, c) => s + (c - mean) ** 2, 0) / counts.length

  return Math.max(0, 1 - variance / 4)
}

// ---------------------------------------------------------------------------
// Carousel / overflow-x demotion (feature-detected)
// ---------------------------------------------------------------------------

/**
 * Returns CAROUSEL_FACTOR when the container or an ancestor has
 * overflow-x: scroll or auto (indicating a horizontal scrolling carousel).
 * Returns 1 when getComputedStyle is unavailable (e.g. happy-dom) — so tests
 * that don't set computed styles are unaffected.
 */
export function maybeCarouselDemotion(container: Element): number {
  if (typeof getComputedStyle !== "function") return 1
  const { CAROUSEL_FACTOR } = SCORE_SIGNALS

  let el: Element | null = container
  let hops = 0
  while (el !== null && hops <= 2) {
    try {
      const style = getComputedStyle(el)
      const ox = style.overflowX
      if (ox === "scroll" || ox === "auto") {
        return CAROUSEL_FACTOR
      }
    } catch {
      // Environment doesn't support getComputedStyle on this element — skip
    }
    el = el.parentElement
    hops++
  }
  return 1
}

// ---------------------------------------------------------------------------
// Composite score
// ---------------------------------------------------------------------------

/**
 * Computes the composite quality score for a candidate group.
 *
 * Formula:
 *   logCount(n)
 *   × structuralSimilarity
 *   × linkDensityFactor   [richness-gated: see below]
 *   × fieldRichness^RICHNESS_EXP
 *   × avgDescendantLogSize
 *   × navDemotion
 *   × shortLabelFactor
 *   × carouselDemotion
 *   × dataBearingReward   ← POSITIVE reward; pure-text lists retain DATA_BEARING_MIN
 *   / SCORE_NORM   (normalise to ~0..1)
 *
 * Link-density gate (Fix A — card-spanning anchor):
 *   Modern product cards wrap their entire content (image + title + price) in
 *   a single card-spanning <a>, making avgLinkDensity → 1.0 and collapsing
 *   (1 - ld) → 0 even for rich cards. To prevent this:
 *   - When fieldRichness ≥ RICH_LD_THRESHOLD (0.6) the factor is set to 1.0
 *     (no link-density penalty at all).
 *   - When fieldRichness < RICH_LD_THRESHOLD the normal (1 - ld) applies.
 *   Nav/chip bars are data-POOR (richness < 0.4) so they still receive the
 *   full link-density penalty and continue to be demoted.
 *
 * Hard nav collapse: if navDemotionFactor returns 0 (literal NAV/HEADER/FOOTER
 * tag), the score collapses to 0. If it returns NAV_HARD_FACTOR, the score
 * is near-zero. High fieldRichness (product cards) out-weighs the soft demotion.
 *
 * Carousel safety: the carousel class token causes hasCarouselToken=true but
 * factor=1 from navDemotionFactor (it is only a soft signal handled by
 * maybeCarouselDemotion). Rich product carousels (richness^2 ≈ 1) override it.
 *
 * Data-bearing reward: product grids where every record has an image/link
 * get factor=1; inner deal-panels with no images/links drop to DATA_BEARING_MIN.
 */
export function compositeScore(container: Element, records: Element[]): number {
  if (records.length === 0) return 0

  const n = records.length
  const ld = avgLinkDensity(records)
  const rich = fieldRichness(records)
  const { factor: navFactor } = navDemotionFactor(container)
  const shortFactor = shortLabelFactor(records)
  const sim = structuralSimilarity(records)
  const descLog = avgDescendantLogSize(records)
  const carouselDemotion = maybeCarouselDemotion(container)
  const bearingReward = dataBearingReward(records)
  const { RICHNESS_EXP, SCORE_NORM, RICH_LD_THRESHOLD } = SCORE_SIGNALS

  // Richness-gated link-density factor: rich product cards (≥ RICH_LD_THRESHOLD)
  // are not penalised by link density even when a card-spanning anchor makes
  // avgLinkDensity → 1.0. Nav/chip bars (richness < threshold) still get (1 - ld).
  const linkDensityFactor = rich >= RICH_LD_THRESHOLD ? 1.0 : (1 - ld)

  const raw =
    logCount(n) *
    sim *
    linkDensityFactor *
    Math.pow(rich, RICHNESS_EXP) *
    descLog *
    navFactor *
    shortFactor *
    carouselDemotion *
    bearingReward

  return raw / SCORE_NORM
}
