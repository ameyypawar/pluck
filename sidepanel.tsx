/**
 * ListPick side panel — v1 entry point.
 *
 * State machine: idle → detecting → preview → exporting → done | empty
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
 */

import { useEffect, useState } from "react"

import { buildTable } from "~src/lib/extraction/infer-columns"
import type { ExtractionTable } from "~src/lib/extraction/types"
import { downloadFile, getMimeType } from "~src/lib/utils/download"
import { sendMessageSafely } from "~src/lib/utils/extension-helpers"
import { logger } from "~src/lib/utils/logger"
import { unparseRows } from "~src/lib/csv/unparse"
import { EXPORT_CONFIG } from "~src/constants/config"
import type {
  CandidateSummary,
  DetectResponse,
  HarvestAndExtractResponse,
  PreviewResponse
} from "~src/types/messages"
import {
  DetectionStatus,
  ExportButton,
  PreviewTable
} from "~src/sidepanel/components"

import "~src/styles/globals.css"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PanelState = "idle" | "detecting" | "preview" | "exporting" | "done" | "empty"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Builds the export filename from EXPORT_CONFIG template. */
function buildFilename(host: string): string {
  const date = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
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

  // On mount: grab the active tab
  useEffect(() => {
    getActiveTab().then((tab) => {
      setActiveTab(tab)
    })
  }, [])

  // Whenever chosenIndex changes while in preview state, refresh the preview
  useEffect(() => {
    if (panelState !== "preview" || activeTab?.id === undefined) return
    void loadPreview(activeTab.id, chosenIndex)
  }, [chosenIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function handleDetect() {
    if (!activeTab?.id) return
    setErrorMsg(null)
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

  async function handleExport() {
    if (!activeTab?.id) return
    setErrorMsg(null)
    setPanelState("exporting")

    // Full extract (no scroll for v1 — user can trigger detect after scrolling manually)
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

    // Serialise to CSV
    const csvColumns = data.table.columns.map((c) => c.key)
    const csv = unparseRows({ columns: csvColumns, rows: data.table.rows })

    // Filename
    const host = (() => {
      try { return new URL(activeTab.url ?? "").hostname } catch { return "page" }
    })()
    const filename = buildFilename(host)

    // Download — panel page has a real DOM so <a download> works fine
    downloadFile(csv, filename, getMimeType("csv"))

    // Update the table so the preview reflects the full set
    setTable(data.table)
    setPanelState("done")
  }

  function handleReset() {
    if (activeTab?.id) {
      void relayToContent(activeTab.id, { type: "CLEAR_HIGHLIGHT" })
    }
    setCandidates([])
    setChosenIndex(0)
    setTable({ columns: [], rows: [] })
    setErrorMsg(null)
    setPanelState("idle")
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const canExport =
    (panelState === "preview" || panelState === "done") && candidates.length > 0

  return (
    <div className="flex h-full min-h-screen flex-col bg-background p-4 font-sans text-text">
      {/* Header */}
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-base font-semibold tracking-tight">ListPick</h1>
        {panelState !== "idle" && (
          <button
            onClick={handleReset}
            className="text-xs text-muted underline hover:text-text"
          >
            Reset
          </button>
        )}
      </header>

      {/* Error banner */}
      {errorMsg && (
        <div className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Detection state / candidate picker */}
      <div className="mb-4">
        <DetectionStatus
          state={panelState}
          candidates={candidates}
          chosenIndex={chosenIndex}
          onCandidateChange={(idx) => {
            setChosenIndex(idx)
            if (activeTab?.id) {
              void relayToContent(activeTab.id, {
                type: "HIGHLIGHT",
                candidateIndex: idx
              })
            }
          }}
        />
      </div>

      {/* Detect button */}
      {(panelState === "idle" || panelState === "empty") && (
        <button
          onClick={handleDetect}
          className="mb-4 w-full rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
        >
          Detect
        </button>
      )}

      {panelState === "detecting" && (
        <div className="mb-4 h-2 w-full overflow-hidden rounded bg-surface-2">
          <div className="h-full animate-pulse rounded bg-accent-light" style={{ width: "60%" }} />
        </div>
      )}

      {/* Preview table */}
      {(panelState === "preview" || panelState === "done") && table.columns.length > 0 && (
        <div className="mb-4 flex-1 overflow-auto">
          <p className="mb-1 text-xs text-muted">
            Preview ({table.rows.length} row{table.rows.length !== 1 ? "s" : ""})
          </p>
          <PreviewTable table={table} />
        </div>
      )}

      {/* Export button */}
      {canExport && (
        <div className="mt-auto">
          <ExportButton
            disabled={!canExport}
            exporting={panelState === "exporting"}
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
          CSV downloaded. Detect again on a new page or reset.
        </p>
      )}
    </div>
  )
}
