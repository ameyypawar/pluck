/**
 * Pluck content script — list-detector.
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
import { HarvestAccumulator } from "~src/lib/harvest/accumulator"
import { harvestAccumulating, harvestByScroll } from "~src/lib/harvest/scroll-harvest"
import { clearHighlight, highlightRecords } from "~src/lib/utils/highlight"
import { logger } from "~src/lib/utils/logger"
import type { DetectionResult } from "~src/lib/detection/types"
import { detectRecords } from "~src/lib/detection/detect-records"
import { coreSignatureOf } from "~src/lib/detection/signature"
import {
  classifyVirtualization,
  hasCssVirtualSignature,
  hasStableCountVirtualSignature
} from "~src/lib/detection/virtual-list"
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
// Helper: settle lazy images in a bounded set of records (issue #2)
//
// On lazy-loaded grids every visible card's <img> may still be a placeholder
// (data:/LQIP) at detect time because the browser hasn't painted the real src
// yet. Calling scrollIntoView + waiting a frame lets the browser swap the
// placeholder for the real URL so pickImageSrc sees currentSrc.
//
// Bounded to MAX_SETTLE_RECORDS so the in-view path is not noticeably slower.
// Feature-detected throughout: no-op in happy-dom/CSP/environments where
// requestAnimationFrame or scrollIntoView are absent.
// ---------------------------------------------------------------------------

const MAX_SETTLE_RECORDS = 12

function rafTick(): Promise<void> {
  if (typeof requestAnimationFrame === "function") {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()))
  }
  return new Promise((resolve) => setTimeout(resolve, 50))
}

async function settleRecords(records: Element[]): Promise<void> {
  const slice = records.slice(0, MAX_SETTLE_RECORDS)
  for (const el of slice) {
    try {
      if (typeof (el as HTMLElement).scrollIntoView === "function") {
        ;(el as HTMLElement).scrollIntoView({ block: "nearest" })
      }
    } catch {
      // scrollIntoView unavailable or CSP — skip
    }
  }
  // Two rAF ticks: first lets layout resolve; second lets lazy loaders fire.
  await rafTick()
  await rafTick()
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

/** Cached result of the most recent `detectRecords` call. */
let lastDetection: DetectionResult | null = null

// ---------------------------------------------------------------------------
// Helper: enrich a candidate with fields + contentSample + candidateId
// ---------------------------------------------------------------------------

const ENRICH_SAMPLE_SIZE = 5

/**
 * Generates a stable candidate identity string from the container's structural
 * path and record count. Used to resolve candidates by id after re-detection
 * rather than relying on positional array index.
 */
function buildCandidateId(c: import("~src/lib/detection/types").RecordCandidate): string {
  // Walk up to 4 ancestors to build a path fragment
  const parts: string[] = []
  let el: Element | null = c.container
  let hops = 0
  while (el && hops < 4) {
    const tag = el.tagName.toLowerCase()
    const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).join("-")
    const id = el.getAttribute("id") ?? ""
    parts.unshift(`${tag}${id ? "#" + id : ""}${cls ? "." + cls : ""}`)
    el = el.parentElement
    hops++
  }
  return `${parts.join(">")}|${c.signature}|${c.records.length}`
}

/**
 * Enriches a candidate in-place with inferred fields, a real content sample,
 * and a stable candidateId. Runs buildTable on a small sample to avoid
 * performance impact from full-table extraction at detection time.
 *
 * Calls settleRecords on the sample first (issue #2) so lazy <img> elements
 * have a chance to swap their placeholder src for a real URL before extraction.
 * Uses a tiny cap (ENRICH_SAMPLE_SIZE) to keep DETECT latency low.
 */
async function enrichCandidate(
  c: import("~src/lib/detection/types").RecordCandidate
): Promise<void> {
  const sample = c.records.slice(0, ENRICH_SAMPLE_SIZE)
  await settleRecords(sample)
  const table = buildTable(sample)

  c.fields = table.columns.map((col) => col.key)
  // Best content sample: prefer title field, fall back to url, then any non-empty value
  const firstRow = table.rows[0] ?? {}
  c.contentSample =
    firstRow["title"] ||
    firstRow["url"] ||
    Object.values(firstRow).find((v) => v && v.length > 0) ||
    c.sampleText.slice(0, 80)

  c.candidateId = buildCandidateId(c)
}

// ---------------------------------------------------------------------------
// Helper: summarise candidates without exposing DOM nodes
// ---------------------------------------------------------------------------

function summariseCandidates(result: DetectionResult): CandidateSummary[] {
  return result.candidates.map((c, i) => ({
    index: i,
    signature: c.signature,
    recordCount: c.records.length,
    score: c.score,
    sampleText: c.sampleText,
    fields: c.fields ?? [],
    contentSample: c.contentSample ?? "",
    candidateId: c.candidateId ?? ""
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
      // Async handler — settleRecords inside enrichCandidate requires async
      ;(async () => {
        lastDetection = detectRecords(document.body)
        // Enrich each candidate with inferred fields + content sample + stable id
        for (const c of lastDetection.candidates) {
          await enrichCandidate(c)
        }
        const candidates = summariseCandidates(lastDetection)
        const chosenIndex =
          lastDetection.chosen !== null
            ? lastDetection.candidates.indexOf(lastDetection.chosen)
            : -1

        logger.log("DETECT", candidates.length, "candidates, chosen:", chosenIndex)

        const response: DetectResponse = { candidates, chosenIndex }
        sendResponse(response)
      })()
      return true // async response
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
      // Async handler — settleRecords before buildTable (issue #2)
      ;(async () => {
        const idx = message.candidateIndex as number
        if (!lastDetection || idx < 0 || idx >= lastDetection.candidates.length) {
          lastDetection = detectRecords(document.body)
        }

        const candidate = lastDetection?.candidates[idx]
        if (!candidate) {
          sendResponse({ table: { columns: [], rows: [] } } satisfies PreviewResponse)
          return
        }

        const previewRecords = candidate.records.slice(0, PREVIEW_ROW_LIMIT)
        // Settle lazy images before extraction so currentSrc is populated (issue #2)
        await settleRecords(previewRecords)
        const table = buildTable(previewRecords)

        logger.log("PREVIEW", table.columns.length, "cols,", table.rows.length, "rows")
        sendResponse({ table } satisfies PreviewResponse)
      })()
      return true // async response
    }

    if (type === "HARVEST_AND_EXTRACT") {
      const idx = message.candidateIndex as number
      const scroll = message.scroll as boolean

      // Async handler — must return true to keep the response channel open
      ;(async () => {
        let harvested = 0
        let virtualList = false
        let virtualizationState: import("~src/lib/detection/types").VirtualizationState = "static"
        const maxAttempts = HARVEST_CONFIG.MAX_SCROLL_ATTEMPTS

        if (scroll) {
          if (!lastDetection) {
            lastDetection = detectRecords(document.body)
            for (const c of lastDetection.candidates) enrichCandidate(c)
          }
          const countBefore = lastDetection?.candidates[idx]?.records.length ?? 0

          // ---------------------------------------------------------------
          // (1) BIND CANDIDATE BY CONTAINER ELEMENT IDENTITY — not by idx.
          //
          // Capture the container Element reference and its core signature
          // ONCE before the scroll loop. This survives re-detection because
          // the container Element object stays in the DOM; candidateId/idx
          // can drift as new rows are discovered during scroll.
          // ---------------------------------------------------------------
          const initialCandidate = lastDetection?.candidates[idx]
          const boundContainer: Element | null = initialCandidate?.container ?? null
          // Derive the match key from the LIVE first record using coreSignatureOf
          // (sorted+deduped children) — the same format used by the MutationObserver
          // and per-step harvestStep query below. The stored .signature is now also
          // canonicalized (makeCandidate step 2), but deriving from the live record
          // is belt-and-suspenders correct and handles any marker-suffix candidates.
          const candidateSig: string = initialCandidate?.records[0]
            ? coreSignatureOf(initialCandidate.records[0])
            : ""

          // ---------------------------------------------------------------
          // (2) DETECT SCROLL SURFACE
          //
          // If the candidate's container (or a close ancestor) has
          // overflow-y: auto/scroll AND scrollHeight > clientHeight, use it
          // as the scrollContainer for the harvest loop. Otherwise scroll window.
          //
          // Feature-detected (getComputedStyle guard): safe in happy-dom / CSP.
          // ---------------------------------------------------------------
          let scrollContainer: Element | undefined = undefined
          if (boundContainer) {
            try {
              const canCompute = typeof getComputedStyle === "function"
              let el: Element | null = boundContainer
              // Walk up at most 6 ancestors to find a scrollable wrapper
              for (let hops = 0; hops < 6 && el; hops++) {
                if (canCompute) {
                  const style = getComputedStyle(el)
                  const oy = style.overflowY
                  if ((oy === "auto" || oy === "scroll") &&
                      el.scrollHeight > el.clientHeight) {
                    scrollContainer = el
                    break
                  }
                }
                el = el.parentElement
              }
            } catch {
              // getComputedStyle unavailable / CSP / detached node — use window
            }
          }

          // ---------------------------------------------------------------
          // Build accumulator + MutationObserver
          //
          // Observer fix: match using coreSignatureOf (sorted+deduped) — the
          // same format used by detect-records coreSignature. Also scans
          // descendants of added subtrees (virtualizers may wrap records).
          // ---------------------------------------------------------------
          const accumulator = new HarvestAccumulator()

          const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
              for (const node of Array.from(mutation.addedNodes)) {
                if (node.nodeType !== Node.ELEMENT_NODE) continue
                const el = node as Element
                if (!candidateSig) continue

                // Check the node itself
                if (coreSignatureOf(el) === candidateSig) {
                  accumulator.add(el)
                  continue
                }

                // Check descendants — virtualizers may add a wrapper div
                // whose children are the actual record elements
                const descendants = Array.from(el.querySelectorAll("*"))
                for (const desc of descendants) {
                  if (coreSignatureOf(desc) === candidateSig) {
                    accumulator.add(desc)
                  }
                }
              }
            }
          })
          observer.observe(document.body, { childList: true, subtree: true })

          // ---------------------------------------------------------------
          // (3) CHEAPENED harvestStep
          //
          // Queries only the bound container for currently-mounted records
          // matching candidateSig via coreSignatureOf — no full re-detect on
          // every step. Full detectRecords runs only once at start (above) and
          // once at the end. If a step's container query returns 0 while the
          // accumulator is non-empty, re-detect once before giving up (handles
          // grid-root remount, e.g. Amazon SPA navigation).
          // ---------------------------------------------------------------
          let resolvedContainer: Element | null = boundContainer

          const harvestStep = (): Element[] => {
            if (!resolvedContainer) return []

            // Query for all elements matching the candidate signature
            const all = Array.from(resolvedContainer.querySelectorAll("*"))
            const matched = all.filter((el) => coreSignatureOf(el) === candidateSig)

            // Re-resolve once if mounted set is unexpectedly empty
            if (matched.length === 0 && accumulator.size > 0) {
              const reDetected = detectRecords(document.body)
              lastDetection = reDetected
              for (const c of reDetected.candidates) enrichCandidate(c)
              // Find the candidate whose first record matches by canonical sig.
              // Compare canonical-on-both-sides: coreSignatureOf(c.records[0])
              // handles both normal candidates (stored sig already canonical after
              // makeCandidate step) and marker-suffix candidates whose stored sig
              // includes a "[..." key that candidateSig (derived from live record)
              // does not carry.
              const recovered = reDetected.candidates.find(
                (c) => c.records[0] && coreSignatureOf(c.records[0]) === candidateSig
              )
              if (recovered) {
                resolvedContainer = recovered.container
                return recovered.records
              }
              return []
            }

            return matched
          }

          const harvestResult = await harvestAccumulating(accumulator, {
            harvestStep,
            scrollContainer,
            maxAttempts,
            onProgress: (done: number, total: number) => {
              postHarvestProgress(done, total)
            }
          })

          observer.disconnect()

          harvested = harvestResult.attempts
          virtualizationState = classifyVirtualization(harvestResult.scrollSamples)
          virtualList = virtualizationState === "replacing"

          // Final full re-detect so lastDetection is fresh
          lastDetection = detectRecords(document.body)
          for (const c of lastDetection.candidates) enrichCandidate(c)

          const countAfter = lastDetection?.candidates[idx]?.records.length ?? 0

          // Fallback: also check CSS virtual signature
          const candidate = lastDetection?.candidates[idx]
          if (candidate) {
            let cssVirtual = false
            try {
              cssVirtual = hasCssVirtualSignature(candidate.records)
            } catch {
              // Defensive: getComputedStyle unavailable or node detached
            }
            const stableVirtual = hasStableCountVirtualSignature({
              countBefore,
              countAfter,
              scrollHeight: document.documentElement.scrollHeight,
              viewportHeight: window.innerHeight
            })
            if (cssVirtual || stableVirtual) {
              virtualList = true
              virtualizationState = "replacing"
            }
            if (virtualList) {
              logger.warn("HARVEST_AND_EXTRACT: virtual list detected")
            }
          }

          // Use accumulated table (deduplicated, extract-while-mounted)
          const table = accumulator.toTable()
          logger.log(
            "HARVEST_AND_EXTRACT",
            "harvested:", harvested,
            "rows:", table.rows.length,
            "virtual:", virtualList,
            "state:", virtualizationState
          )

          const response: HarvestAndExtractResponse = {
            table,
            harvested,
            virtualList,
            virtualizationState
          }
          sendResponse(response)
          return
        }

        if (!lastDetection) {
          lastDetection = detectRecords(document.body)
          for (const c of lastDetection.candidates) enrichCandidate(c)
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

        // Settle lazy images before extraction so currentSrc is populated (issue #2)
        await settleRecords(candidate.records)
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
