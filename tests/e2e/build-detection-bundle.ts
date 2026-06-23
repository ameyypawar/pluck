/**
 * Builds the browser-runnable bundles for Playwright tests.
 *
 * detection-bundle.js — exposes:
 *   window.pluck.detectRecords(root)
 *   window.pluck.buildTable(records)
 *
 * harvest-bundle.js — exposes the full harvest surface:
 *   window.pluckHarvest.HarvestAccumulator
 *   window.pluckHarvest.harvestAccumulating
 *   window.pluckHarvest.coreSignatureOf
 *   window.pluckHarvest.detectRecords
 *   window.pluckHarvest.buildTable
 *
 * Both are called by the Playwright globalSetup before any test suite runs.
 */

import * as esbuild from "esbuild"
import path from "node:path"

const projectRoot = path.resolve(__dirname, "../..")

/** Shared esbuild alias config — maps the Plasmo ~src/* path alias. */
const sharedAlias = {
  "~src": path.join(projectRoot, "src"),
  "~constants": path.join(projectRoot, "src/constants"),
  "~lib": path.join(projectRoot, "src/lib")
}

export async function buildDetectionBundle(): Promise<void> {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "detection-bundle-entry.ts")],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "window.pluck",
    target: "chrome120",
    alias: sharedAlias,
    outfile: path.join(__dirname, "detection-bundle.js"),
    logLevel: "warning"
  })
}

export async function buildHarvestBundle(): Promise<void> {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "harvest-bundle-entry.ts")],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "window.pluckHarvest",
    target: "chrome120",
    alias: sharedAlias,
    outfile: path.join(__dirname, "harvest-bundle.js"),
    logLevel: "warning"
  })
}

// Allow running directly: npx tsx tests/e2e/build-detection-bundle.ts
if (require.main === module) {
  Promise.all([buildDetectionBundle(), buildHarvestBundle()])
    .then(() => console.log("detection-bundle.js + harvest-bundle.js built"))
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
