/**
 * Discriminated-union message types for Pluck's chrome.runtime.sendMessage
 * protocol between the side panel, background service worker, and the
 * list-detector content script.
 *
 * Pattern mirrors tubio/src/types/messages.ts — each request type is a
 * dedicated interface with a `type` discriminant, all assembled into a
 * `RuntimeMessage` union at the bottom.
 *
 * IMPORTANT: Elements / DOM nodes must NEVER cross this boundary. The content
 * script serialises results to plain data before returning.
 */

import type { VirtualizationState } from "~src/lib/detection/types"
import type { ExtractionTable } from "~src/lib/extraction/types"

// ---------------------------------------------------------------------------
// Serialisable summary of a detected candidate (no DOM nodes)
// ---------------------------------------------------------------------------

/** Serialisable per-candidate summary returned to the panel across the boundary. */
export interface CandidateSummary {
  /** Index into the `candidates` array held by the content script. */
  index: number
  /** Tag-based signature string (e.g. "LI×12"). */
  signature: string
  /** Number of detected record elements in this candidate. */
  recordCount: number
  /** Composite quality score (higher is better). */
  score: number
  /** Preview text sampled from the first record (raw; kept for back-compat). */
  sampleText: string
  /**
   * Inferred field/column names from buildTable on a small sample of the
   * candidate's records. Used to build human-readable picker labels.
   * e.g. ["title","price","image"] for a product grid.
   */
  fields: string[]
  /**
   * A real content sample from the title-ish field of the first record.
   * e.g. "Seiko Men's Collection Analog Black Dial..." for a product card.
   */
  contentSample: string
  /**
   * Stable candidate identity string. Allows the panel to address a candidate
   * by id rather than by positional index when re-detecting.
   */
  candidateId: string
}

// ---------------------------------------------------------------------------
// Request / response shapes
// ---------------------------------------------------------------------------

// --- DETECT ----------------------------------------------------------------

export interface DetectRequest {
  type: "DETECT"
}

export interface DetectResponse {
  candidates: CandidateSummary[]
  /** Index of the chosen (highest-scored) candidate, or -1 if none found. */
  chosenIndex: number
}

// --- HIGHLIGHT -------------------------------------------------------------

export interface HighlightRequest {
  type: "HIGHLIGHT"
  candidateIndex: number
}

export interface HighlightResponse {
  ok: boolean
}

// --- CLEAR_HIGHLIGHT -------------------------------------------------------

export interface ClearHighlightRequest {
  type: "CLEAR_HIGHLIGHT"
}

export interface ClearHighlightResponse {
  ok: boolean
}

// --- PREVIEW ---------------------------------------------------------------

/** How many rows to include in a preview table (trimmed in the content script). */
export const PREVIEW_ROW_LIMIT = 10

export interface PreviewRequest {
  type: "PREVIEW"
  candidateIndex: number
}

export interface PreviewResponse {
  table: ExtractionTable
}

// --- HARVEST_AND_EXTRACT ---------------------------------------------------

export interface HarvestAndExtractRequest {
  type: "HARVEST_AND_EXTRACT"
  candidateIndex: number
  /** When true, the content script will scroll-harvest before extracting. */
  scroll: boolean
}

export interface HarvestAndExtractResponse {
  table: ExtractionTable
  /**
   * Number of scroll *steps* performed (0 when `scroll` was false).
   * This is the loop iteration count, NOT the number of rows captured.
   * The actual harvested row count is `table.rows.length`.
   */
  harvested: number
  /**
   * True when the content script detected a virtualised list pattern
   * (position:absolute/transform:translateY rows, or stable row count with
   * very large scrollHeight). The panel should warn the user that only
   * on-screen rows were captured.
   *
   * Not set when `virtualizationState === "appending"` (lazy-append lists
   * where the accumulator captures all rows — no warning needed).
   */
  virtualList?: boolean
  /**
   * Three-state virtualization classification from the accumulating harvest.
   *   "replacing" → true virtual/windowed renderer (rows replace on scroll;
   *                  only a window of rows is in the DOM at once).
   *   "appending" → lazy-load append (rows are added but not removed;
   *                  accumulator captures everything — full export achieved).
   *   "static"    → finite static list (no scroll-based loading).
   * Absent for non-scroll harvests.
   */
  virtualizationState?: VirtualizationState
}

// --- HARVEST_PROGRESS (content script → panel, broadcast) -----------------

/**
 * Posted by the content script during a scroll harvest to report progress.
 * The panel listens for this directly via chrome.runtime.onMessage.
 * This is intentionally NOT relayed through the SW — it is a broadcast
 * from the CS to any listening extension page.
 */
export interface HarvestProgressMessage {
  type: "HARVEST_PROGRESS"
  /** Number of scroll attempts completed so far. */
  done: number
  /** Maximum scroll attempts configured. */
  total: number
}

// --- REQUEST_HOST_PERMISSION (panel → SW) ----------------------------------

export interface RequestHostPermissionRequest {
  type: "REQUEST_HOST_PERMISSION"
  origin: string
}

export interface RequestHostPermissionResponse {
  granted: boolean
}

// --- RELAY (SW internal routing — panel ↔ content) -------------------------

/**
 * The SW wraps outbound-to-content messages in this envelope so the
 * background can forward them to the active tab without knowing the payload
 * structure.
 */
export interface RelayToContentRequest {
  type: "RELAY_TO_CONTENT"
  tabId: number
  payload: ContentScriptRequest
}

// ---------------------------------------------------------------------------
// Union types
// ---------------------------------------------------------------------------

/** All messages a content script can receive. */
export type ContentScriptRequest =
  | DetectRequest
  | HighlightRequest
  | ClearHighlightRequest
  | PreviewRequest
  | HarvestAndExtractRequest

/** All messages the background service worker can receive. */
export type RuntimeMessage =
  | DetectRequest
  | HighlightRequest
  | ClearHighlightRequest
  | PreviewRequest
  | HarvestAndExtractRequest
  | HarvestProgressMessage
  | RequestHostPermissionRequest
  | RelayToContentRequest
