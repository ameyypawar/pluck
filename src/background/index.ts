/**
 * ListPick background service worker.
 *
 * Responsibilities (step 6 scope):
 *   1. Open the side panel when the action icon is clicked.
 *   2. Relay content-script messages from the panel to the active tab.
 *   3. Handle REQUEST_HOST_PERMISSION from the panel.
 *
 * Design constraints
 * ------------------
 * - SW is short-lived; no in-memory singletons. Cross-request state lives in
 *   `chrome.storage.session` (cleared when the browser profile session ends).
 * - The SW only RELAYS; all DOM work runs in the content script.
 * - Message routing is intentionally thin — no business logic here.
 */

import { sendTabMessageSafely } from "~src/lib/utils/extension-helpers"
import { logger } from "~src/lib/utils/logger"
import type {
  ContentScriptRequest,
  DetectResponse,
  HarvestAndExtractResponse,
  HighlightResponse,
  ClearHighlightResponse,
  PreviewResponse,
  RequestHostPermissionRequest,
  RequestHostPermissionResponse,
  RuntimeMessage
} from "~src/types/messages"

// ---------------------------------------------------------------------------
// Action click → open side panel
// ---------------------------------------------------------------------------

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err: unknown) => logger.error("setPanelBehavior failed", err))

// ---------------------------------------------------------------------------
// Message router
// ---------------------------------------------------------------------------

type AnyResponse =
  | DetectResponse
  | HighlightResponse
  | ClearHighlightResponse
  | PreviewResponse
  | HarvestAndExtractResponse
  | RequestHostPermissionResponse
  | { error: string }

chrome.runtime.onMessage.addListener(
  (
    message: RuntimeMessage,
    sender,
    sendResponse: (r: AnyResponse) => void
  ) => {
    // Only accept messages from our own extension (panel or content script)
    if (sender.id !== chrome.runtime.id) return false

    const { type } = message

    // -----------------------------------------------------------------------
    // Host-permission request — panel asks SW to call permissions.request()
    // because extensions pages cannot call it directly in MV3 (only the SW
    // or a user-gesture handler can).
    // -----------------------------------------------------------------------
    if (type === "REQUEST_HOST_PERMISSION") {
      const req = message as RequestHostPermissionRequest
      chrome.permissions.request(
        { origins: [req.origin] },
        (granted) => {
          sendResponse({ granted } satisfies RequestHostPermissionResponse)
        }
      )
      return true // async
    }

    // -----------------------------------------------------------------------
    // Relay: panel → SW → active-tab content script
    // The panel sends one of the ContentScriptRequest types with a `tabId`
    // attached under a wrapper. We forward the inner payload to that tab.
    // -----------------------------------------------------------------------
    if (type === "RELAY_TO_CONTENT") {
      const { tabId, payload } = message as {
        type: "RELAY_TO_CONTENT"
        tabId: number
        payload: ContentScriptRequest
      }

      ;(async () => {
        const result = await sendTabMessageSafely<AnyResponse>(tabId, payload)
        if (result.success && result.data !== undefined) {
          sendResponse(result.data)
        } else {
          sendResponse({ error: result.error ?? "content script did not respond" })
        }
      })()

      return true // async
    }

    return false
  }
)
