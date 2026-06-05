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
 * SW relay pattern
 * ----------------
 * The panel sends RELAY_TO_CONTENT to the SW, which unwraps the payload and
 * calls chrome.tabs.sendMessage to this script. The SW is transparent; this
 * script only needs to respond to the inner payload types.
 *
 * Scroll harvest + progress reporting
 * ------------------------------------
 * HARVEST_AND_EXTRACT with scroll:true runs the harvestByScroll loop here in
 * the content script (not the SW), keeping all DOM access local.
 *
 * Because a long scroll-harvest can outlive a single sendResponse window,
 * the content script posts HARVEST_PROGRESS events via chrome.runtime.sendMessage
 * so the panel can update a progress bar without relying on a single held
 * response. The final HARVEST_AND_EXTRACT response is returned normally once
 * scrolling is complete.
 *
 * Virtual-list detection
 * ----------------------
 * During scroll harvest, the content script checks for virtualised-list
 * signatures (position:absolute rows, or stable record count with very large
 * scrollHeight). If detected, the response includes `virtualList: true` so
 * the panel can show an honest notice.
 */

import type { PlasmoCSConfig } from "plasmo"

import { buildTable } from "~src/lib/extraction/infer-columns"
import { harvestByScroll } from "~src/lib/harvest/scroll-harvest"
import { clearHighlight, highlightRecords } from "~src/lib/utils/highlight"
import { logger } from "~src/lib/utils/logger"
import type { DetectionResult } from "~src/lib/detection/types"
import { detectRecords } from "~src/lib/detection/detect-records"
import { hasCssVirtualSignature, hasStableCountVirtualSignature } from "~src/lib/detection/virtual-list"
import type {
  CandidateSummary,
  ClearHighlightResponse,
  DetectResponse,
  HarvestAndExtractResponse,
  HarvestProgressMessage,
  HighlightResponse,
  PreviewResponse
} from "~src/types/messages"
import { PREVIEW_ROW_LIMIT } from "~src/types/messages"
import { HARVEST_CONFIG } from "~src/constants/config"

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
// Helper: post progress to the panel
// ---------------------------------------------------------------------------

function postHarvestProgress(done: number, total: number): void {
  try {
    const msg: HarvestProgressMessage = { type: "HARVEST_PROGRESS", done, total }
    chrome.runtime.sendMessage(msg)
  } catch {
    // Ignore if extension context has been invalidated
  }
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
      return false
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
        let virtualList = false
        const maxAttempts = HARVEST_CONFIG.MAX_SCROLL_ATTEMPTS

        if (scroll) {
          // Sample the initial record count before scrolling for Signature B check
          if (!lastDetection) {
            lastDetection = detectRecords(document.body)
          }
          const countBefore = lastDetection?.candidates[idx]?.records.length ?? 0

          const result = await harvestByScroll(
            () => {
              const detected = detectRecords(document.body)
              lastDetection = detected
              const candidate = detected.candidates[idx]
              return candidate?.records.length ?? 0
            },
            {
              maxAttempts,
              onProgress: (done: number, total: number) => {
                postHarvestProgress(done, total)
              }
            }
          )
          harvested = result.attempts

          // Re-detect one final time so lastDetection is fresh
          lastDetection = detectRecords(document.body)

          const countAfter = lastDetection?.candidates[idx]?.records.length ?? 0

          // Check virtual-list signatures
          const candidate = lastDetection?.candidates[idx]
          if (candidate) {
            const cssVirtual = hasCssVirtualSignature(candidate.records)
            const stableVirtual = hasStableCountVirtualSignature({
              countBefore,
              countAfter,
              scrollHeight: document.documentElement.scrollHeight,
              viewportHeight: window.innerHeight
            })
            virtualList = cssVirtual || stableVirtual
            if (virtualList) {
              logger.warn("HARVEST_AND_EXTRACT: virtual list detected")
            }
          }
        } else if (!lastDetection) {
          lastDetection = detectRecords(document.body)
        }

        const candidate = lastDetection?.candidates[idx]
        if (!candidate) {
          const response: HarvestAndExtractResponse = {
            table: { columns: [], rows: [] },
            harvested,
            virtualList
          }
          sendResponse(response)
          return
        }

        const table = buildTable(candidate.records)
        logger.log(
          "HARVEST_AND_EXTRACT",
          "harvested:", harvested,
          "rows:", table.rows.length,
          "virtual:", virtualList
        )

        const response: HarvestAndExtractResponse = { table, harvested, virtualList }
        sendResponse(response)
      })()

      return true // async response
    }

    return false
  }
)
