/**
 * Builds the browser-runnable detection bundle for Playwright tests.
 *
 * Bundles src/lib/detection/detect-records.ts + src/lib/extraction/infer-columns.ts
 * into a standalone IIFE (tests/e2e/detection-bundle.js) that exposes:
 *   window.pluck.detectRecords(root)
 *   window.pluck.buildTable(records)
 *
 * Called by the Playwright globalSetup before any test suite runs.
 */

import * as esbuild from "esbuild"
import path from "node:path"

const projectRoot = path.resolve(__dirname, "../..")

export async function buildDetectionBundle(): Promise<void> {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "detection-bundle-entry.ts")],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "window.pluck",
    target: "chrome120",
    // Map the Plasmo ~src/* path alias used throughout the source tree
    alias: {
      "~src": path.join(projectRoot, "src"),
      "~constants": path.join(projectRoot, "src/constants"),
      "~lib": path.join(projectRoot, "src/lib")
    },
    outfile: path.join(__dirname, "detection-bundle.js"),
    logLevel: "warning"
  })
}

// Allow running directly: npx tsx tests/e2e/build-detection-bundle.ts
if (require.main === module) {
  buildDetectionBundle()
    .then(() => console.log("detection-bundle.js built"))
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
