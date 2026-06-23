/**
 * Playwright globalSetup — runs once before any test file.
 *
 * Builds both bundles:
 *   - detection-bundle.js  used by detection.e2e.ts (window.pluck)
 *   - harvest-bundle.js    used by live-dom.e2e.ts  (window.pluckHarvest)
 */

import { buildDetectionBundle, buildHarvestBundle } from "./build-detection-bundle"

export default async function globalSetup(): Promise<void> {
  await Promise.all([buildDetectionBundle(), buildHarvestBundle()])
}
