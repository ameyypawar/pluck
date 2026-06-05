/**
 * ListPick content script — list-detector.
 *
 * Injected into every page (run_at: document_idle). Receives messages from the
 * side panel (relayed via the background SW) and responds with serialisable
 * data — never raw DOM elements.
 *
 * Module-level state
 * ------------------
 * `lastDetection` caches the most recent DetectionResult so subsequent
 * HIGHLIGHT / PREVIEW / HARVEST_AND_EXTRACT messages can address candidates
 * by index without re-walking the DOM.
 *
 * SW relay pattern (step 6)
 * -------------------------
 * The panel sends RELAY_TO_CONTENT to the SW, which unwraps the payload and
 * calls chrome.tabs.sendMessage to this script. The SW is transparent; this
 * script only needs to respond to the inner payload types.
 *
 * Scroll harvest
 * --------------
 * HARVEST_AND_EXTRACT with scroll:true runs the harvestByScroll loop here in
 * the content script (not the SW), keeping all DOM access local. Progress is
 * not streamed — the panel waits for the final response. For very long pages
 * this is fine within the default 10 s timeout used by sendTabMessageSafely.
 */

import type { PlasmoCSConfig } from "plasmo"

import { buildTable } from "~src/lib/extraction/infer-columns"
import { harvestByScroll } from "~src/lib/harvest/scroll-harvest"
import { clearHighlight, highlightRecords } from "~src/lib/utils/highlight"
import { logger } from "~src/lib/utils/logger"
import type { DetectionResult } from "~src/lib/detection/types"
import { detectRecords } from "~src/lib/detection/detect-records"
import type {
  CandidateSummary,
  ClearHighlightResponse,
  DetectResponse,
  HarvestAndExtractResponse,
  HighlightResponse,
  PreviewResponse
} from "~src/types/messages"
import { PREVIEW_ROW_LIMIT } from "~src/types/messages"

// ---------------------------------------------------------------------------
// Plasmo content script config
// ---------------------------------------------------------------------------

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  run_at: "document_idle"
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

/** Cached result of the most recent `detectRecords` call. */
let lastDetection: DetectionResult | null = null

// ---------------------------------------------------------------------------
// Helper: summarise candidates without exposing DOM nodes
// ---------------------------------------------------------------------------

function summariseCandidates(result: DetectionResult): CandidateSummary[] {
  return result.candidates.map((c, i) => ({
    index: i,
    signature: c.signature,
    recordCount: c.records.length,
    score: c.score,
    sampleText: c.sampleText
  }))
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener(
  (
    message: { type: string; [key: string]: unknown },
    sender,
    sendResponse
  ) => {
    // Security: only accept messages from our own extension
    if (sender.id !== chrome.runtime.id) return false

    const { type } = message

    if (type === "DETECT") {
      lastDetection = detectRecords(document.body)
      const candidates = summariseCandidates(lastDetection)
      const chosenIndex =
        lastDetection.chosen !== null
          ? lastDetection.candidates.indexOf(lastDetection.chosen)
          : -1

      logger.log("DETECT", candidates.length, "candidates, chosen:", chosenIndex)

      const response: DetectResponse = { candidates, chosenIndex }
      sendResponse(response)
      return false // synchronous response
    }

    if (type === "HIGHLIGHT") {
      const idx = message.candidateIndex as number
      if (!lastDetection || idx < 0 || idx >= lastDetection.candidates.length) {
        sendResponse({ ok: false } satisfies HighlightResponse)
        return false
      }
      highlightRecords(lastDetection.candidates[idx].records)
      sendResponse({ ok: true } satisfies HighlightResponse)
      return false
    }

    if (type === "CLEAR_HIGHLIGHT") {
      clearHighlight()
      sendResponse({ ok: true } satisfies ClearHighlightResponse)
      return false
    }

    if (type === "PREVIEW") {
      const idx = message.candidateIndex as number
      if (!lastDetection || idx < 0 || idx >= lastDetection.candidates.length) {
        // Re-detect if we have no cached result
        lastDetection = detectRecords(document.body)
      }

      const candidate = lastDetection?.candidates[idx]
      if (!candidate) {
        sendResponse({ table: { columns: [], rows: [] } } satisfies PreviewResponse)
        return false
      }

      const previewRecords = candidate.records.slice(0, PREVIEW_ROW_LIMIT)
      const table = buildTable(previewRecords)

      logger.log("PREVIEW", table.columns.length, "cols,", table.rows.length, "rows")
      sendResponse({ table } satisfies PreviewResponse)
      return false
    }

    if (type === "HARVEST_AND_EXTRACT") {
      const idx = message.candidateIndex as number
      const scroll = message.scroll as boolean

      // Async handler — must return true to keep the response channel open
      ;(async () => {
        let harvested = 0

        if (scroll) {
          // Use the currently chosen candidate's record count as the signal
          const result = await harvestByScroll(
            () => {
              const detected = detectRecords(document.body)
              lastDetection = detected
              const candidate = detected.candidates[idx]
              return candidate?.records.length ?? 0
            }
          )
          harvested = result.attempts
          // After scrolling, re-detect once more so lastDetection is fresh
          lastDetection = detectRecords(document.body)
        } else if (!lastDetection) {
          lastDetection = detectRecords(document.body)
        }

        const candidate = lastDetection?.candidates[idx]
        if (!candidate) {
          const response: HarvestAndExtractResponse = {
            table: { columns: [], rows: [] },
            harvested
          }
          sendResponse(response)
          return
        }

        const table = buildTable(candidate.records)
        logger.log(
          "HARVEST_AND_EXTRACT",
          "harvested:", harvested,
          "rows:", table.rows.length
        )

        const response: HarvestAndExtractResponse = { table, harvested }
        sendResponse(response)
      })()

      return true // async response
    }

    return false
  }
)
