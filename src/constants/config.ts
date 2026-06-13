/**
 * Central configuration for all Pluck subsystems.
 * Change values here — never inline magic numbers in source.
 */

export const DETECTION_CONFIG = {
  /** Minimum sibling count for a group to be considered a record list. */
  MIN_RECORDS: 3,

  /** Record count at which the recordCount score component saturates (kept for
   *  back-compat; no longer used in the composite score formula). */
  MAX_RECORDS_FOR_SCORE: 50,

  /**
   * Jaccard similarity threshold (over child-tag SETS) for the tolerant
   * sibling grouping in groupSiblingsByTolerantSignature. Cards that share
   * most child tags but differ in optional children (colour swatch, coupon
   * badge, etc.) still cluster together.
   */
  TOLERANT_JACCARD: 0.6
} as const

/**
 * Tunable parameters for the composite scoring signals.
 *
 * LINK_DENSITY_HARD  — avgLinkDensity threshold above which the score is
 *                      near-zero (nav/chip bars). Handled via (1 - ld) in the
 *                      composite: at ld=1.0 the link-density factor becomes 0.
 * NAV_HARD_FACTOR    — score multiplier when a hard role (tablist/navigation…)
 *                      is found on the container or an ancestor.
 * NAV_SOFT_FACTOR    — score multiplier when a nav class token (breadcrumb,
 *                      chip, filter…) is found — demotes but doesn't zero out.
 * CAROUSEL_FACTOR    — light demotion for overflow-x scroll containers; rich
 *                      product carousels' fieldRichness^2 overrides it.
 * RICHNESS_EXP       — exponent applied to fieldRichness (^2 amplifies the
 *                      gap between single-field chips and multi-field cards).
 * SHORT_LABEL_LEN    — median record text length below which SHORT_LABEL_FACTOR
 *                      applies.
 * SHORT_LABEL_FACTOR — multiplier for short-median-label candidates (chips avg
 *                      8-12 chars; product titles 60-120 chars).
 * SCORE_NORM         — divisor to keep the composite score in a sane 0..1 band.
 *                      Calibrated so a rich 10-card product grid ≈ 0.8–0.9.
 * RICH_LD_THRESHOLD  — fieldRichness threshold above which link-density no
 *                      longer penalises the candidate. Modern product cards wrap
 *                      their entire content (image + title + price) in a single
 *                      card-spanning <a>, making avgLinkDensity → 1.0 and
 *                      collapsing (1 - ld) → 0 even for rich cards. Nav/chip
 *                      bars are data-POOR (richness < 0.4) so they continue to
 *                      receive the full link-density penalty.
 */
export const SCORE_SIGNALS = {
  NAV_HARD_FACTOR: 0.02,
  NAV_SOFT_FACTOR: 0.1,
  CAROUSEL_FACTOR: 0.3,
  RICHNESS_EXP: 2,
  SHORT_LABEL_LEN: 20,
  SHORT_LABEL_FACTOR: 0.15,
  SCORE_NORM: 8,
  /**
   * Minimum multiplicative factor applied to the composite score for
   * data-bearing reward. A value of 0.6 means a pure text-only list still
   * keeps 60% of its score; a fully image+link-bearing grid keeps 100%.
   * POSITIVE — never zeroes out a candidate.
   */
  DATA_BEARING_MIN: 0.6,
  /**
   * fieldRichness threshold above which link-density does NOT penalise a
   * candidate. Text-list records (news headlines, job titles) with richness ≥
   * 0.4 must not be dominated by a link-density penalty just because their
   * primary content IS a title link.
   *
   * Nav/chip bars score ≤ 0.2 on fieldRichness (no image, no price, no long
   * text, single short label) so they still receive the full (1 -
   * avgLinkDensity) penalty and continue to be demoted.
   *
   * Breadcrumb items (class token triggers NAV_SOFT_FACTOR=0.1) are separately
   * demoted via the nav demotion factor and remain correctly suppressed even
   * when their richness reaches ~0.2.
   *
   * HN story rows (richness ≈ 0.413, title link + domain + rank) clear this
   * threshold; HN subtext rows (richness ≈ 0.387, metadata only) fall just
   * below it and retain the link-density penalty, correctly de-prioritising
   * metadata-only rows in favour of headline-bearing rows.
   *
   * Product cards (richness ≥ 0.6) are also protected — the change from 0.6
   * to 0.4 is strictly more inclusive. They continue to bypass the penalty.
   */
  RICH_LD_THRESHOLD: 0.4
} as const

export const HARVEST_CONFIG = {
  /** Maximum scroll attempts when paginating a lazy-loaded list. */
  MAX_SCROLL_ATTEMPTS: 30,
  /** Milliseconds to wait between scroll attempts. */
  SCROLL_WAIT_MS: 1000,
  /** Number of consecutive scroll steps that must add zero new fingerprints
   *  before the accumulating harvest loop terminates. */
  SETTLE_ZERO_STEPS: 3,
  /** Fraction of window.innerHeight to scroll per step in accumulating harvest. */
  STEP_FRACTION: 0.8,
  /** Max chars used for text-based fingerprinting (when no stable data-* attr). */
  FINGERPRINT_LEN: 120,
  /**
   * Generic data-* attributes that unambiguously identify a record (not a
   * slot/position). Checked in order; first match wins.
   *
   * MUST NOT include positional/index attributes (data-index, data-idx,
   * data-position, data-row, data-col, data-i, data-n, data-key) — virtual
   * renderers (react-window, TanStack Virtual) rewrite those to the slot index,
   * not the record identity, causing distinct records to collide on the same
   * fingerprint key.
   */
  STABLE_ID_ATTRS: [
    "data-asin",
    "data-id",
    "data-sku",
    "data-product-id",
    "data-uuid",
    "data-itemid",
    "data-entity-id",
    "data-item-id"
  ]
} as const

export const EXPORT_CONFIG = {
  /**
   * Minimum fraction of rows a column must appear in to be included in the
   * CSV output. Columns below this threshold are dropped.
   */
  COLUMN_PRESENCE_THRESHOLD: 0.5,

  /**
   * Template for the exported CSV filename.
   * Placeholders: {host}, {date} (YYYY-MM-DD).
   */
  FILENAME_TEMPLATE: "pluck_{host}_{date}.csv"
} as const
