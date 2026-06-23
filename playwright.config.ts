/**
 * Playwright configuration for Pluck end-to-end / real-DOM detection tests.
 *
 * Runs separately from vitest (pnpm test:e2e vs pnpm test).
 * Uses a real Chromium instance without the extension loaded — the detection
 * logic is injected as a bundled script via page.addScriptTag instead.
 *
 * For tests that need the actual MV3 extension loaded, use the
 * launchPersistentContext pattern from tubio; those tests live in a separate
 * file (extension.e2e.ts) and are skipped here.
 */

import { defineConfig, devices } from "@playwright/test"
import path from "node:path"

export default defineConfig({
  testDir: path.join(__dirname, "tests/e2e"),
  // Do NOT match vitest *.test.ts files
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: path.join(__dirname, "tests/e2e/global-setup.ts"),
  use: {
    // Detection tests load HTML via page.setContent — no navigation needed
    // headless is fine for logic tests; set headed for visual debugging
    headless: true,
    viewport: { width: 1280, height: 900 },
    trace: "off",
    // Generous timeout for large real-DOM snapshots
    navigationTimeout: 30_000,
    actionTimeout: 10_000
  },
  projects: [
    {
      // JS-blocked snapshot suite — frozen DOM, no lazy images, no scroll.
      // Route interception policy lives inside runDetectionInPage().
      name: "chromium",
      testMatch: "**/detection.e2e.ts",
      use: { ...devices["Desktop Chrome"] }
    },
    {
      // JS-enabled live-DOM suite — real lazy images, real scroll, real MutationObserver.
      // Must NOT share page-route policy with the detection project.
      name: "live-dom",
      testMatch: "**/live-dom.e2e.ts",
      use: { ...devices["Desktop Chrome"] }
    }
  ],
  // Keep e2e output separate from vitest coverage
  outputDir: "tests/e2e/test-results"
})
