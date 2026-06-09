/**
 * Entry point for the esbuild-bundled detection harness used in Playwright tests.
 *
 * Bundles detectRecords + buildTable into a self-contained browser IIFE that
 * exposes them on `window.pluck` so Playwright tests can call them via
 * page.evaluate() against a real Chromium document.
 *
 * Built by: pnpm exec esbuild tests/e2e/detection-bundle-entry.ts --bundle
 *   --platform=browser --format=iife --global-name=window.pluck
 *   --outfile=tests/e2e/detection-bundle.js
 * (run automatically by playwright.config.ts globalSetup)
 */

export { detectRecords } from "../../src/lib/detection/detect-records"
export { buildTable } from "../../src/lib/extraction/infer-columns"
