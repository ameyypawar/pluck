// @vitest-environment happy-dom
/**
 * Test utility: reads an HTML fixture file from disk and parses it into a
 * happy-dom Document. Uses DOMParser (available in happy-dom) so the returned
 * document is a proper HTMLDocument with querySelector etc.
 *
 * Usage in tests (must run in happy-dom environment):
 *
 *   import { loadFixture } from "~src/lib/__fixtures__/load-fixture"
 *   const doc = await loadFixture("product-grid")
 *   const body = doc.body
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"

const FIXTURE_DIR = join(__dirname)

/**
 * Synchronously loads a fixture by name (without `.html` extension) and
 * returns its parsed HTMLDocument.
 */
export function loadFixture(name: string): Document {
  const html = readFileSync(join(FIXTURE_DIR, `${name}.html`), "utf8")
  return new DOMParser().parseFromString(html, "text/html")
}
