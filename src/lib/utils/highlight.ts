/**
 * DOM highlight helpers for ListPick.
 *
 * Injects a <style> tag to visually outline detected record elements and tags
 * them with a data attribute so they can be targeted by CSS.
 *
 * Read-only with respect to page content: only adds/removes a style tag and a
 * data attribute — never touches text, images, or link hrefs.
 */

const STYLE_ID = "listpick-highlight"
const DATA_ATTR = "data-listpick"

/**
 * Adds `data-listpick` attributes to each element in `records` and injects
 * a `<style>` tag that draws a visible outline around them.
 * Calling this again replaces the previous highlight set.
 */
export function highlightRecords(records: Element[]): void {
  clearHighlight()

  const style = document.createElement("style")
  style.id = STYLE_ID
  style.textContent = `
    [${DATA_ATTR}] {
      outline: 2px solid #2563eb !important;
      outline-offset: 2px !important;
      background-color: rgba(37, 99, 235, 0.06) !important;
    }
  `
  document.head.appendChild(style)

  for (const el of records) {
    el.setAttribute(DATA_ATTR, "")
  }
}

/**
 * Removes the highlight style tag and the `data-listpick` attribute from all
 * previously tagged elements.
 */
export function clearHighlight(): void {
  document.getElementById(STYLE_ID)?.remove()
  for (const el of Array.from(document.querySelectorAll(`[${DATA_ATTR}]`))) {
    el.removeAttribute(DATA_ATTR)
  }
}
