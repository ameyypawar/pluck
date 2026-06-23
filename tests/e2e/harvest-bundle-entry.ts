/**
 * Entry point for the esbuild-bundled harvest harness used in live-DOM Playwright tests.
 *
 * Exposes the real production harvest surface on `window.pluckHarvest` so
 * live-dom.e2e.ts can drive the actual accumulator/observer pipeline against a
 * real Chromium document — not a reimplementation.
 *
 * Built by globalSetup (build-detection-bundle.ts) alongside detection-bundle.js.
 */

export { HarvestAccumulator } from "../../src/lib/harvest/accumulator"
export { harvestAccumulating } from "../../src/lib/harvest/scroll-harvest"
export { coreSignatureOf } from "../../src/lib/detection/signature"
export { detectRecords } from "../../src/lib/detection/detect-records"
export { buildTable } from "../../src/lib/extraction/infer-columns"
