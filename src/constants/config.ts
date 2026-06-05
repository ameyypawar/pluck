/**
 * Central configuration for all ListPick subsystems.
 * Change values here — never inline magic numbers in source.
 */

export const DETECTION_CONFIG = {
  /** Minimum sibling count for a group to be considered a record list. */
  MIN_RECORDS: 3,

  /** Score weights used by scoreCandidate. */
  SCORE_WEIGHTS: {
    /** Reward for having more records (capped at MAX_RECORDS_FOR_SCORE). */
    recordCount: 0.3,
    /** Penalty multiplier for high variance in child-element counts. */
    uniformityPenalty: 0.25,
    /** Reward for consistent DOM depth across siblings. */
    depthConsistency: 0.2,
    /** Reward for text density (non-empty text nodes / total children). */
    textDensity: 0.25
  },

  /** Record count at which the recordCount score component saturates. */
  MAX_RECORDS_FOR_SCORE: 50
} as const

export const HARVEST_CONFIG = {
  /** Maximum scroll attempts when paginating a lazy-loaded list. */
  MAX_SCROLL_ATTEMPTS: 30,
  /** Milliseconds to wait between scroll attempts. */
  SCROLL_WAIT_MS: 1000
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
  FILENAME_TEMPLATE: "listpick_{host}_{date}.csv"
} as const
