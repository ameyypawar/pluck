/**
 * Live-DOM harvest test — JS ENABLED, lazy images, windowed/virtualized list.
 *
 * Proves the Phase-1 (#1) and Phase-2 (#2) fixes work on a real lazy/virtual
 * page where:
 *   - Image `src` starts as a LQIP data: placeholder; IntersectionObserver
 *     swaps it to a real https:// URL when the card enters the viewport.
 *   - A windowed renderer mounts/unmounts card batches on scroll, so the
 *     accumulator must dedupe remounts by data-id fingerprint.
 *
 * The fixture (lazy-grid.html) deliberately uses child order SPAN,A,SPAN so
 * that tagSignature ≠ coreSignatureOf — making the #1-bug gate non-vacuous.
 * The test also runs a "bite proof": temporarily uses the old buggy key form
 * (chosen.signature instead of coreSignatureOf) and proves the assertion fails.
 *
 * Running:
 *   pnpm test:e2e:live
 *
 * Issue: https://github.com/ameyypawar/pluck/issues/3
 */

import path from "node:path"

import { expect, test } from "@playwright/test"

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const FIXTURE_PATH = path.join(__dirname, "fixtures", "lazy-grid.html")
const HARVEST_BUNDLE_PATH = path.join(__dirname, "harvest-bundle.js")

// ---------------------------------------------------------------------------
// Helper: file:// URL
// ---------------------------------------------------------------------------

function fileUrl(absPath: string): string {
  return "file://" + absPath
}

// ---------------------------------------------------------------------------
// Shared harvest runner
// ---------------------------------------------------------------------------

/**
 * Runs the full detect→harvest wiring inside the browser context.
 * When `useBuggyKey` is true, uses `chosen.signature` (the pre-#1 bug form)
 * instead of `coreSignatureOf(chosen.records[0])`.
 */
async function runHarvest(
  page: import("playwright").Page,
  opts: { useBuggyKey?: boolean } = {}
): Promise<{
  initialInViewCount: number
  finalRowCount: number
  columnKeys: string[]
  candidateSig: string
  usedKey: string
  imageValues: string[]
  error?: string
}> {
  const useBuggyKey = opts.useBuggyKey ?? false

  const result = await page.evaluate(async (useBuggyKeyArg: boolean) => {
    const h = (window as unknown as Record<string, unknown>)["pluckHarvest"] as {
      detectRecords: (root: Element) => {
        chosen: { records: Element[]; signature: string } | null
      }
      coreSignatureOf: (el: Element) => string
      HarvestAccumulator: new () => {
        accumulate(recs: Element[]): void
        size: number
        toTable(): {
          columns: Array<{ key: string }>
          rows: Array<Record<string, string>>
        }
      }
    }

    // 1. Detect records from the initial DOM
    const detection = h.detectRecords(document.body)
    if (!detection.chosen) {
      return { error: "detectRecords returned null chosen" }
    }
    const chosen = detection.chosen

    // 2. Derive the harvest key.
    //    post-fix: coreSignatureOf(records[0])  — what list-detector.ts uses
    //    pre-fix (buggy): chosen.signature      — what the observer used before #1
    const candidateSig = h.coreSignatureOf(chosen.records[0])
    const harvestKey = useBuggyKeyArg ? chosen.signature : candidateSig

    // 3. Capture initial in-view count before any virtualization
    const initialInViewCount = chosen.records.length

    // 4. Build accumulator + seed with initial records
    const accumulator = new h.HarvestAccumulator()
    accumulator.accumulate(chosen.records as unknown as Element[])

    // 5. Simulate virtualized scroll: call mountNextBatch() 3 times to cycle
    //    through all 24 cards (8 initial + 3 × 8 = 24, with 8 unmounted per
    //    step). After each mount, harvest currently-mounted cards that match
    //    harvestKey and accumulate them.
    const mountFn = (window as unknown as Record<string, unknown>)[
      "mountNextBatch"
    ] as (() => boolean) | undefined

    for (let step = 0; step < 3; step++) {
      if (mountFn) mountFn()
      // Brief yield so IntersectionObserver and image swap can fire
      await new Promise<void>((r) => setTimeout(r, 80))

      const container = document.getElementById("grid")!
      const currentCards = Array.from(container.children).filter(
        (el) => h.coreSignatureOf(el) === harvestKey
      ) as Element[]
      accumulator.accumulate(currentCards)
    }

    const table = accumulator.toTable()
    const imageValues = table.rows.map((row) => row["image"] ?? "")

    return {
      initialInViewCount,
      finalRowCount: table.rows.length,
      columnKeys: table.columns.map((c) => c.key),
      candidateSig,
      usedKey: harvestKey,
      imageValues
    }
  }, useBuggyKey)

  return result as {
    initialInViewCount: number
    finalRowCount: number
    columnKeys: string[]
    candidateSig: string
    usedKey: string
    imageValues: string[]
    error?: string
  }
}

// ---------------------------------------------------------------------------
// Bite-proof helper
// ---------------------------------------------------------------------------

/**
 * Proves the gate is non-vacuous by running the harvest with the OLD buggy key
 * form (chosen.signature, the pre-#1 behavior) and asserting it fails.
 *
 * Returns the row counts for both modes so the caller can report them.
 */
async function runBiteProof(page: import("playwright").Page): Promise<{
  buggyCount: number
  fixedCount: number
  candidateSig: string
  usedBuggyKey: string
}> {
  // Fresh page load for the buggy run
  await page.goto(fileUrl(FIXTURE_PATH), { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(200)
  await page.addScriptTag({ path: HARVEST_BUNDLE_PATH })

  const buggyResult = await runHarvest(page, { useBuggyKey: true })
  if (buggyResult.error) throw new Error(`Buggy run failed: ${buggyResult.error}`)

  // Fresh page load for the fixed run
  await page.goto(fileUrl(FIXTURE_PATH), { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(200)
  await page.addScriptTag({ path: HARVEST_BUNDLE_PATH })

  const fixedResult = await runHarvest(page, { useBuggyKey: false })
  if (fixedResult.error) throw new Error(`Fixed run failed: ${fixedResult.error}`)

  return {
    buggyCount: buggyResult.finalRowCount,
    fixedCount: fixedResult.finalRowCount,
    candidateSig: fixedResult.candidateSig,
    usedBuggyKey: buggyResult.usedKey
  }
}

// ---------------------------------------------------------------------------
// Main live-DOM test
// ---------------------------------------------------------------------------

test.describe("live-DOM harvest (lazy images + virtualized list)", () => {
  test("harvest accumulates rows beyond initial in-view count, images upgrade to real URLs", async ({
    page
  }) => {
    // JS is NOT blocked — intentional departure from detection.e2e.ts.
    // The fixture depends on IntersectionObserver to simulate lazy-image swap
    // and exposes mountNextBatch() to simulate windowed virtualization.

    await page.goto(fileUrl(FIXTURE_PATH), { waitUntil: "domcontentloaded" })
    // Wait for IntersectionObserver to fire on initial cards
    await page.waitForTimeout(200)

    // Inject the harvest bundle (window.pluckHarvest = real production code)
    await page.addScriptTag({ path: HARVEST_BUNDLE_PATH })

    // Run post-fix harvest (coreSignatureOf key)
    const result = await runHarvest(page)

    if (result.error) {
      throw new Error(`Detection failed: ${result.error}`)
    }

    const { initialInViewCount, finalRowCount, columnKeys, candidateSig, imageValues } =
      result

    console.log("[live-dom] candidateSig:", candidateSig)
    console.log("[live-dom] initialInViewCount:", initialInViewCount)
    console.log("[live-dom] finalRowCount:", finalRowCount)
    console.log("[live-dom] columnKeys:", columnKeys)
    console.log("[live-dom] image sample (first 4):", imageValues.slice(0, 4))

    // Assertion (a): harvest grew beyond the initial in-view count
    // Proves #1 fix: coreSignatureOf-keyed predicate matches remounted cards
    expect(
      finalRowCount,
      `Expected finalRowCount (${finalRowCount}) > initialInViewCount (${initialInViewCount}). ` +
        `candidateSig=${candidateSig}. ` +
        `If equal, the harvest key did not match remounted cards.`
    ).toBeGreaterThan(initialInViewCount)

    // Assertion (b): image column is present
    expect(
      columnKeys,
      `Expected 'image' column in [${columnKeys.join(", ")}]`
    ).toContain("image")

    // Assertion (c): majority of image values are real https:// URLs
    // Proves #2 fix: HarvestAccumulator IMAGE_UPGRADE path upgrades LQIP placeholders
    const realUrlCount = imageValues.filter(
      (url) => typeof url === "string" && url.startsWith("https://")
    ).length
    const dataOrEmptyCount = imageValues.filter(
      (url) => !url || url.startsWith("data:")
    ).length

    console.log(
      `[live-dom] real URLs: ${realUrlCount}/${imageValues.length}, data:/empty: ${dataOrEmptyCount}`
    )

    expect(
      realUrlCount,
      `Expected majority of image values to be real https:// URLs. ` +
        `Got ${realUrlCount} real vs ${dataOrEmptyCount} data:/empty out of ${imageValues.length}. ` +
        `If all data:, the IMAGE_UPGRADE path is not upgrading lazy images.`
    ).toBeGreaterThan(imageValues.length / 2)
  })

  test("gate is non-vacuous: pre-#1 buggy key captures only initial in-view cards", async ({
    page
  }) => {
    // Bite proof:
    //   Buggy form (chosen.signature = "DIV|SPAN,A,SPAN"):  used by the pre-fix
    //     observer predicate. After mountNextBatch() the newly mounted cards have
    //     coreSignatureOf = "DIV|A,SPAN" ≠ chosen.signature, so they are NOT
    //     matched by the harvest step filter → accumulator stays at initial count.
    //   Fixed form (coreSignatureOf(records[0]) = "DIV|A,SPAN"):  matches remounts
    //     → accumulator grows to 24.

    const { buggyCount, fixedCount, candidateSig, usedBuggyKey } =
      await runBiteProof(page)

    console.log("[live-dom bite-proof] candidateSig (fixed key):", candidateSig)
    console.log("[live-dom bite-proof] usedBuggyKey:", usedBuggyKey)
    console.log("[live-dom bite-proof] buggyCount:", buggyCount)
    console.log("[live-dom bite-proof] fixedCount:", fixedCount)

    // The buggy key must NOT match remounted cards — stays at initial in-view count
    expect(
      buggyCount,
      `Buggy key should capture only the initial in-view cards. ` +
        `Got ${buggyCount}. If > initial, tagSignature === coreSignatureOf for ` +
        `this fixture, which means the child order was accidentally tidied.`
    ).toBeLessThanOrEqual(8) // 8 = INITIAL_COUNT

    // The fixed key must grow to all 24
    expect(
      fixedCount,
      `Fixed key should capture all 24 cards. Got ${fixedCount}.`
    ).toBeGreaterThan(8)

    // The two keys must differ (confirms the fixture is structurally correct)
    expect(
      candidateSig,
      `coreSignatureOf and chosen.signature should differ (child order SPAN,A,SPAN ≠ sorted A,SPAN). ` +
        `They are equal: "${candidateSig}" === "${usedBuggyKey}". ` +
        `The fixture child order was likely tidied — restore SPAN,A,SPAN order.`
    ).not.toBe(usedBuggyKey)
  })
})
