/**
 * Browser download helpers for ListPick.
 *
 * Adapted from tubio/src/lib/utils/download.ts — Blob + <a download> approach,
 * which works from extension side-panel pages that have a DOM context.
 * No chrome.downloads API needed: the panel page runs as a normal extension
 * page with full DOM access, so <a download> is sufficient.
 */

/**
 * Triggers a browser file download using a Blob object URL and a hidden <a>.
 * Cleans up the object URL after the click to avoid memory leaks.
 */
export function downloadFile(
  content: string | Blob,
  filename: string,
  mimeType = "text/plain"
): void {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)

  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  // Defer revocation so the browser has time to initiate the download
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

/**
 * Returns the MIME type string for a given file extension.
 * Defaults to "text/plain" for unknown extensions.
 */
export function getMimeType(format: string): string {
  const mimeTypes: Record<string, string> = {
    csv: "text/csv",
    txt: "text/plain",
    json: "application/json",
    zip: "application/zip"
  }
  return mimeTypes[format] ?? "text/plain"
}
