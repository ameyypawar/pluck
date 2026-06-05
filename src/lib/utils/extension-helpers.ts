/**
 * Extension context helpers for ListPick.
 *
 * Adapted from tubio/src/lib/utils/extension-helpers.ts — trimmed to the
 * subset actually used by steps 5 and 6: context validity check, a safe
 * panel→SW message sender, and a SW→content tab message sender.
 */

/** Returns true when the extension context is still live. */
export function isExtensionContextValid(): boolean {
  try {
    return !!chrome?.runtime?.id
  } catch {
    return false
  }
}

/** Patterns that indicate a broken or invalidated extension channel. */
const EXTENSION_ERROR_PATTERNS = [
  "Extension context invalidated",
  "Could not establish connection",
  "Receiving end does not exist",
  "The message port closed",
  "No tab with id",
  "Cannot access"
] as const

function isExtensionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return EXTENSION_ERROR_PATTERNS.some((p) => msg.includes(p))
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(
      () => reject(new Error(`Request timed out after ${ms}ms`)),
      ms
    )
    promise
      .then((v) => { clearTimeout(id); resolve(v) })
      .catch((e) => { clearTimeout(id); reject(e) })
  })
}

export interface SafeMessageResult<T = unknown> {
  success: boolean
  data?: T
  error?: string
}

const DEFAULT_TIMEOUT_MS = 10_000

/**
 * Send a message from an extension page (panel / popup) to the background
 * service worker via `chrome.runtime.sendMessage`.
 */
export async function sendMessageSafely<T = unknown>(
  message: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<SafeMessageResult<T>> {
  if (!isExtensionContextValid()) {
    return { success: false, error: "Extension context invalidated — refresh the page" }
  }
  try {
    const data = await withTimeout(
      chrome.runtime.sendMessage(message) as Promise<T>,
      timeoutMs
    )
    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      error: isExtensionError(error)
        ? "Extension connection lost — refresh the page"
        : (error instanceof Error ? error.message : String(error))
    }
  }
}

/**
 * Send a message from the background service worker to a specific tab's
 * content script via `chrome.tabs.sendMessage`.
 */
export async function sendTabMessageSafely<T = unknown>(
  tabId: number,
  message: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<SafeMessageResult<T>> {
  if (!isExtensionContextValid()) {
    return { success: false, error: "Extension context invalidated" }
  }
  try {
    const sendPromise = new Promise<T>((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
        } else {
          resolve(response as T)
        }
      })
    })
    const data = await withTimeout(sendPromise, timeoutMs)
    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      error: isExtensionError(error)
        ? "Extension connection lost — refresh the page"
        : (error instanceof Error ? error.message : String(error))
    }
  }
}
