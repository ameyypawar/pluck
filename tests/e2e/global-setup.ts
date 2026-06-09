/**
 * Playwright globalSetup — runs once before any test file.
 *
 * Builds the detection+extraction bundle (detection-bundle.js) that the
 * detection.e2e.ts suite injects into Chromium pages via page.addScriptTag.
 */

import { buildDetectionBundle } from "./build-detection-bundle"

export default async function globalSetup(): Promise<void> {
  await buildDetectionBundle()
}
