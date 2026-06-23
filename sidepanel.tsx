/**
 * Pluck side panel — v1 entry point.
 *
 * State machine: idle → detecting → preview → harvesting → exporting → done | empty
 *
 * The panel is intentionally thin:
 *   - It drives detection and preview by sending messages via the SW relay.
 *   - CSV serialisation and download happen entirely in this page (it has a
 *     real DOM, so Blob + <a download> works without chrome.downloads).
 *   - The SW only relays; no business logic lives there.
 *
 * Message flow:
 *   panel → chrome.runtime.sendMessage(RELAY_TO_CONTENT { tabId, payload })
 *   SW    → chrome.tabs.sendMessage(tabId, payload)
 *   CS    → returns serialisable response
 *   SW    → sendResponse(data)
 *   panel ← receives data
 *
 *   For scroll-harvest progress the content script posts
 *   chrome.runtime.sendMessage(HARVEST_PROGRESS { done, total }) events that
 *   the panel listens for directly, followed by the final HARVEST_AND_EXTRACT
 *   response through the normal relay.
 */

import { useEffect, useRef, useState } from "react"

import { buildTable } from "~src/lib/extraction/infer-columns"
import type { ExtractionTable } from "~src/lib/extraction/types"
import { downloadFile, getMimeType } from "~src/lib/utils/download"
import {
  isExtensionContextValid,
  sendMessageSafely
} from "~src/lib/utils/extension-helpers"
import { logger } from "~src/lib/utils/logger"
import { unparseRows } from "~src/lib/csv/unparse"
import { EXPORT_CONFIG } from "~src/constants/config"
import type {
  CandidateSummary,
  DetectResponse,
  HarvestAndExtractResponse,
  HarvestProgressMessage,
  PreviewResponse
} from "~src/types/messages"
import {
  CandidatePicker,
  DetectionStatus,
  ExportButton,
  Header,
  PreviewTable
} from "~src/sidepanel/components"

import "~src/styles/globals.css"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PanelState =
  | "idle"
  | "detecting"
  | "preview"
  | "harvesting"
  | "exporting"
  | "done"
  | "empty"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Builds the export filename from EXPORT_CONFIG template. */
function buildFilename(host: string): string {
  const date = new Date().toISOString().slice(0, 10)
  return EXPORT_CONFIG.FILENAME_TEMPLATE.replace("{host}", host).replace("{date}", date)
}

/** Gets the active tab in the current window. */
async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs[0] ?? null)
    })
  })
}

/** Sends a message to the content script via the SW relay. */
async function relayToContent<T>(
  tabId: number,
  payload: { type: string; [key: string]: unknown }
): Promise<T | null> {
  const result = await sendMessageSafely<T>({
    type: "RELAY_TO_CONTENT",
    tabId,
    payload
  })
  if (!result.success || result.data === undefined) {
    logger.warn("relay failed:", result.error)
    return null
  }
  return result.data
}

// ---------------------------------------------------------------------------
// Panel component
// ---------------------------------------------------------------------------

export default function SidePanel() {
  const [panelState, setPanelState] = useState<PanelState>("idle")
  const [activeTab, setActiveTab] = useState<chrome.tabs.Tab | null>(null)
  const [candidates, setCandidates] = useState<CandidateSummary[]>([])
  const [chosenIndex, setChosenIndex] = useState(0)
  const [table, setTable] = useState<ExtractionTable>({ columns: [], rows: [] })
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [harvestProgress, setHarvestProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  const [scrollEnabled, setScrollEnabled] = useState(false)
  const [virtualListWarning, setVirtualListWarning] = useState(false)

  // Track active tab for cleanup on unmount
  const activeTabRef = useRef<chrome.tabs.Tab | null>(null)
  activeTabRef.current = activeTab

  // On mount: grab the active tab
  useEffect(() => {
    getActiveTab().then((tab) => {
      setActiveTab(tab)
    })

    // Listen for HARVEST_PROGRESS events from the content script
    const onMessage = (
      message: HarvestProgressMessage | { type: string }
    ) => {
      if (!isExtensionContextValid()) return
      if (message.type === "HARVEST_PROGRESS") {
        const msg = message as HarvestProgressMessage
        setHarvestProgress({ done: msg.done, total: msg.total })
      }
    }

    chrome.runtime.onMessage.addListener(onMessage)

    // On unmount: clear highlight on the page and remove listener
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage)
      const tab = activeTabRef.current
      if (tab?.id && isExtensionContextValid()) {
        void relayToContent(tab.id, { type: "CLEAR_HIGHLIGHT" })
      }
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Whenever chosenIndex changes while in preview state, refresh highlight + preview
  useEffect(() => {
    if (panelState !== "preview" || activeTab?.id === undefined) return
    void relayToContent(activeTab.id, { type: "HIGHLIGHT", candidateIndex: chosenIndex })
    void loadPreview(activeTab.id, chosenIndex)
  }, [chosenIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function handleDetect() {
    if (!activeTab?.id) return
    setErrorMsg(null)
    setVirtualListWarning(false)
    setHarvestProgress(null)
    setPanelState("detecting")

    const data = await relayToContent<DetectResponse>(activeTab.id, { type: "DETECT" })

    if (!data) {
      setErrorMsg("Could not reach the page. Is the content script loaded?")
      setPanelState("idle")
      return
    }

    if (data.candidates.length === 0) {
      setPanelState("empty")
      return
    }

    setCandidates(data.candidates)
    const initial = data.chosenIndex >= 0 ? data.chosenIndex : 0
    setChosenIndex(initial)

    // Highlight chosen candidate on the page
    await relayToContent(activeTab.id, { type: "HIGHLIGHT", candidateIndex: initial })

    // Load preview table
    await loadPreview(activeTab.id, initial)
    setPanelState("preview")
  }

  async function loadPreview(tabId: number, idx: number) {
    const data = await relayToContent<PreviewResponse>(tabId, {
      type: "PREVIEW",
      candidateIndex: idx
    })
    if (data) {
      setTable(data.table)
    }
  }

  async function handleCandidateChange(idx: number) {
    setChosenIndex(idx)
    if (activeTab?.id) {
      await relayToContent(activeTab.id, { type: "HIGHLIGHT", candidateIndex: idx })
    }
  }

  async function handleExport() {
    if (!activeTab?.id) return
    setErrorMsg(null)
    setVirtualListWarning(false)
    setHarvestProgress(null)

    if (scrollEnabled) {
      // Request host permission before starting scroll-harvest
      const origin = (() => {
        try {
          const url = new URL(activeTab.url ?? "")
          return `${url.protocol}//${url.hostname}/*`
        } catch {
          return null
        }
      })()

      if (origin) {
        const permResult = await sendMessageSafely<{ granted: boolean }>({
          type: "REQUEST_HOST_PERMISSION",
          origin
        })
        if (!permResult.success || !permResult.data?.granted) {
          setErrorMsg(
            "Host permission denied — exporting visible rows only."
          )
          setScrollEnabled(false)
          // Fall through to in-view export below
          return handleInViewExport()
        }
      }

      setPanelState("harvesting")

      const data = await relayToContent<HarvestAndExtractResponse>(activeTab.id, {
        type: "HARVEST_AND_EXTRACT",
        candidateIndex: chosenIndex,
        scroll: true
      })

      setHarvestProgress(null)

      if (!data) {
        setErrorMsg("Scroll harvest failed. Try exporting visible rows instead.")
        setPanelState("preview")
        return
      }

      // Show virtual-list warning only when the renderer is replacing
      // (true windowed/virtual list). When "appending" the accumulator captured
      // all rows — no warning needed.
      if (data.virtualList && data.virtualizationState !== "appending") {
        setVirtualListWarning(true)
      }

      if (data.table.rows.length === 0) {
        setErrorMsg("Harvest returned no rows. Try detecting again.")
        setPanelState("preview")
        return
      }

      finishExport(data.table)
    } else {
      await handleInViewExport()
    }
  }

  async function handleInViewExport() {
    if (!activeTab?.id) return
    setPanelState("exporting")

    const data = await relayToContent<HarvestAndExtractResponse>(activeTab.id, {
      type: "HARVEST_AND_EXTRACT",
      candidateIndex: chosenIndex,
      scroll: false
    })

    if (!data || data.table.rows.length === 0) {
      setErrorMsg("Extraction returned no rows. Try detecting again.")
      setPanelState("preview")
      return
    }

    finishExport(data.table)
  }

  function finishExport(exportTable: ExtractionTable) {
    const csvColumns = exportTable.columns.map((c) => c.key)
    const csv = unparseRows({ columns: csvColumns, rows: exportTable.rows })

    const host = (() => {
      try {
        return new URL(activeTab?.url ?? "").hostname
      } catch {
        return "page"
      }
    })()

    downloadFile(csv, buildFilename(host), getMimeType("csv"))
    setTable(exportTable)
    setPanelState("done")
  }

  function handleReset() {
    if (activeTab?.id && isExtensionContextValid()) {
      void relayToContent(activeTab.id, { type: "CLEAR_HIGHLIGHT" })
    }
    setCandidates([])
    setChosenIndex(0)
    setTable({ columns: [], rows: [] })
    setErrorMsg(null)
    setHarvestProgress(null)
    setScrollEnabled(false)
    setVirtualListWarning(false)
    setPanelState("idle")
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const isInPreview = panelState === "preview" || panelState === "done"
  const canExport = isInPreview && candidates.length > 0
  const isExporting =
    panelState === "exporting" || panelState === "harvesting"

  const showRedetect =
    panelState === "preview" || panelState === "done" || panelState === "empty"

  const harvestPct =
    harvestProgress && harvestProgress.total > 0
      ? Math.round((harvestProgress.done / harvestProgress.total) * 100)
      : null

  return (
    <div className="flex h-full min-h-screen flex-col bg-background p-4 font-sans text-text">
      <Header
        showReset={panelState !== "idle"}
        onReset={handleReset}
        onRedetect={showRedetect ? handleDetect : undefined}
      />

      {/* Error banner */}
      {errorMsg && (
        <div
          role="alert"
          className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {errorMsg}
        </div>
      )}

      {/* Virtual-list warning */}
      {virtualListWarning && (
        <div
          role="status"
          className="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-700"
        >
          This list uses virtual scrolling — only on-screen rows were captured.
          Scroll manually to see more rows, then re-detect.
        </div>
      )}

      {/* Detection state indicator */}
      <div className="mb-4">
        <DetectionStatus state={panelState} />
      </div>

      {/* Candidate picker — visible once candidates are available */}
      {candidates.length > 0 && !isExporting && (
        <div className="mb-4">
          <CandidatePicker
            candidates={candidates}
            chosenIndex={chosenIndex}
            onChange={handleCandidateChange}
          />
        </div>
      )}

      {/* Detect button */}
      {(panelState === "idle" || panelState === "empty") && (
        <button
          onClick={handleDetect}
          className="mb-4 w-full rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
        >
          Detect list
        </button>
      )}

      {/* Detecting progress bar */}
      {panelState === "detecting" && (
        <div className="mb-4 h-1.5 w-full overflow-hidden rounded bg-surface-2">
          <div className="h-full animate-pulse rounded bg-accent-light" style={{ width: "60%" }} />
        </div>
      )}

      {/* Harvesting progress */}
      {panelState === "harvesting" && (
        <div className="mb-4 space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-surface-2">
            <div
              className="h-full rounded bg-accent transition-all duration-300"
              style={{ width: harvestPct !== null ? `${harvestPct}%` : "30%" }}
            />
          </div>
          <p className="text-xs text-muted">
            {harvestProgress
              ? `Harvesting… ${harvestProgress.done} / ${harvestProgress.total} scrolls`
              : "Harvesting…"}
          </p>
        </div>
      )}

      {/* Preview table */}
      {isInPreview && table.columns.length > 0 && (
        <div className="mb-4 flex-1 overflow-auto">
          <p className="mb-1 text-xs text-muted">
            Preview ({table.rows.length} row{table.rows.length !== 1 ? "s" : ""})
          </p>
          <PreviewTable table={table} />
        </div>
      )}

      {/* Export controls — sticky at bottom */}
      {canExport && (
        <div className="mt-auto space-y-2 pt-2">
          {/* Scroll-harvest toggle */}
          {panelState !== "done" && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={scrollEnabled}
                onChange={(e) => setScrollEnabled(e.target.checked)}
                className="rounded border-border accent-accent"
              />
              Load all items by scrolling (may take a minute)
            </label>
          )}
          <ExportButton
            disabled={!canExport}
            exporting={isExporting}
            rowCount={
              panelState === "done"
                ? table.rows.length
                : (candidates[chosenIndex]?.recordCount ?? 0)
            }
            onExport={handleExport}
          />
        </div>
      )}

      {panelState === "done" && (
        <p className="mt-2 text-center text-xs text-muted">
          CSV downloaded. Re-detect or reset to start over.
        </p>
      )}
    </div>
  )
}
