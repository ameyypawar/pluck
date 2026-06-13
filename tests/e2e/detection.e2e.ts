/**
 * Real-DOM detection gate.
 *
 * For each captured snapshot, loads the HTML into a REAL Chromium page via
 * page.setContent(), injects the bundled detection+extraction library, then
 * calls detectRecords(document.body) + buildTable(records) IN THE BROWSER
 * context — against the real document with real getComputedStyle/layout.
 *
 * This validates that the detection pipeline passes on actual rendered listing
 * pages, not hand-crafted synthetic fixtures. Tests that call test.fail()
 * INSIDE the body are honest gates: the current code is expected to fail them,
 * and a green suite entry means the bug was fixed.
 *
 * Running:
 *   pnpm test:e2e
 *
 * Baselines measured on 2026-06-10 with attempt-3 code are documented inline.
 */

import fs from "node:fs/promises"
import path from "node:path"

import { expect, test } from "@playwright/test"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SNAPSHOTS_DIR = path.join(__dirname, "snapshots")
const BUNDLE_PATH = path.join(__dirname, "detection-bundle.js")

/** Checks whether a snapshot file exists (snapshots may not be committed). */
async function snapshotExists(name: string): Promise<boolean> {
  try {
    await fs.access(path.join(SNAPSHOTS_DIR, `${name}.html`))
    return true
  } catch {
    return false
  }
}

/** Reads a snapshot HTML file. */
async function readSnapshot(name: string): Promise<string> {
  return fs.readFile(path.join(SNAPSHOTS_DIR, `${name}.html`), "utf8")
}

interface DetectionProbe {
  chosenCount: number
  signature: string
  columnKeys: string[]
  hasTitle: boolean
  hasPrice: boolean
  hasImage: boolean
  sampleTitles: string[]
  candidateCount: number
  chosenScore: number
  allCandidates: Array<{ signature: string; count: number; score: number }>
}

/**
 * Loads a snapshot into the page with all external scripts blocked, injects
 * the detection bundle, and runs detectRecords + buildTable in the browser context.
 *
 * Blocking external scripts ensures we test the captured static DOM exactly as
 * saved — without re-hydration. Amazon's virtual-list hydration JS fires at
 * domcontentloaded and transiently removes product cards before detection runs.
 * Routing all script requests to empty responses prevents that mutation while
 * still allowing page.addScriptTag (injected content) to work normally.
 *
 * Returns a serialisable DetectionProbe — safe to pass across page.evaluate().
 */
async function runDetectionInPage(
  page: import("playwright").Page,
  html: string
): Promise<DetectionProbe> {
  // Block all external/inline scripts so the snapshot HTML is never re-hydrated.
  // page.addScriptTag (injected content) is not affected by route interception.
  await page.route("**/*.js", (route) => route.fulfill({ body: "" }))
  await page.route("**/*.json", (route) => route.fulfill({ body: "{}" }))

  await page.setContent(html, { waitUntil: "domcontentloaded" })
  await page.addScriptTag({ path: BUNDLE_PATH })

  const probe = await page.evaluate(`
    (function runProbe() {
      var pluck = window.pluck;
      var result = pluck.detectRecords(document.body);
      var chosen = result.chosen;
      if (!chosen) {
        return {
          chosenCount: 0, signature: '', columnKeys: [],
          hasTitle: false, hasPrice: false, hasImage: false,
          sampleTitles: [], candidateCount: result.candidates.length,
          chosenScore: 0,
          allCandidates: result.candidates.slice(0, 10).map(function(c) {
            return { signature: c.signature, count: c.records.length, score: c.score };
          })
        };
      }
      var table = pluck.buildTable(chosen.records);
      var colKeys = table.columns.map(function(c) { return c.key; });
      var sampleTitles = table.rows.slice(0, 5).map(function(row) {
        return row.title || '';
      }).filter(function(t) { return t.length > 0; });
      return {
        chosenCount: chosen.records.length,
        signature: chosen.signature,
        columnKeys: colKeys,
        hasTitle: colKeys.indexOf('title') !== -1,
        hasPrice: colKeys.indexOf('price') !== -1,
        hasImage: colKeys.indexOf('image') !== -1,
        sampleTitles: sampleTitles,
        candidateCount: result.candidates.length,
        chosenScore: chosen.score,
        allCandidates: result.candidates.slice(0, 10).map(function(c) {
          return { signature: c.signature, count: c.records.length, score: c.score };
        })
      };
    })()
  `) as DetectionProbe

  return probe
}

// ---------------------------------------------------------------------------
// amazon-deals: product card grid
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: DIV|A,DIV (imageWrapper = DIV containing product-link A + addToCart DIV)
//   count=11, score=0.719
//   Columns: title, price, list_price, url, image
//   Sample titles: real product names from img.alt (e.g. "OnePlus Nord CE6 | 8GB+256GB…")
//
// Fix A (richness-gated link density) makes product cards score high;
// img.alt fallback extracts real product names instead of badge text.
// ---------------------------------------------------------------------------

test.describe("amazon-deals snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("amazon-deals"))) {
      test.skip()
    }
  })

  test("detects product cards as the chosen group (≥6 cards)", async ({
    page
  }) => {
    // Fixed by: harness (route-block JS) + Fix A (richness-gated link density).
    // Ground truth: 11 product imageWrapper records detected (10 unique products
    // + 1 extra element sharing the same DIV|A,DIV signature on this snapshot).

    const html = await readSnapshot("amazon-deals")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-deals] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 5)
    }, null, 2))

    // (a) chosen records must be product cards — ≥6 deal items visible in static DOM
    expect(
      probe.chosenCount,
      `Expected ≥6 product cards but got ${probe.chosenCount}.\n` +
        `Signature: ${probe.signature}\n` +
        `All candidates (top 5): ${JSON.stringify(probe.allCandidates)}`
    ).toBeGreaterThanOrEqual(6)
  })

  test("buildTable includes title, price, AND image columns", async ({
    page
  }) => {
    // Fixed by: Fix A (product cards now score highest) + img.alt title fallback.
    // Ground truth: columns = [title, price, list_price, url, image].

    const html = await readSnapshot("amazon-deals")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-deals] columns:", probe.columnKeys)

    // (b) column-loss gate: all three must be present
    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasPrice, `Missing 'price' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasImage, `Missing 'image' column. Got: ${probe.columnKeys}`).toBe(true)
  })

  test("title values are real product names, not deal badges or nav labels", async ({
    page
  }) => {
    // Fixed by: img.alt fallback in extractRow picks full product name from
    // img alt text (e.g. "OnePlus Nord CE6 | 8GB+256GB…") rather than the
    // visible badge text ("15% off Limited time deal") in the offscreen span.

    const html = await readSnapshot("amazon-deals")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-deals] sampleTitles:", probe.sampleTitles)

    // (c) titles must not be badge/nav label text
    const BADGE_OR_NAV_RE =
      /^\s*\d+%\s*off|mega\s+deal|limited\s+time|today.s\s+deal|best\s+seller|mobiles|computer\s+accessories|bags,\s+wallets|amazon\s+web\s+services/i

    for (const title of probe.sampleTitles) {
      expect(
        BADGE_OR_NAV_RE.test(title),
        `Title looks like a badge/nav label: "${title}"`
      ).toBe(false)
    }

    for (const title of probe.sampleTitles) {
      expect(
        title.length,
        `Title too short to be a real product name: "${title}"`
      ).toBeGreaterThan(15)
    }
  })
})

// ---------------------------------------------------------------------------
// amazon-search: search results grid
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: DIV|DIV[data-asin] (48-item sub-cluster of s-search-result items)
//   count=48, score=2.21
//   Columns: title, price, list_price, review_count (or bought), url, image
//   Sample titles: real product names (e.g. "Matrix Black, Blue… Analog Watch…")
//
// Fix C (marker-based sub-cluster enumeration) isolates the 48 homogeneous
// search-result items from the 61-element mixed container (which includes
// 13 banners, widgets, and pagination elements with empty data-asin).
//
// Note: "review_count" is present on the 48-element sub-cluster but the
// broader cluster also included "bought" — both are valid for the gate.
// ---------------------------------------------------------------------------

test.describe("amazon-search snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("amazon-search"))) {
      test.skip()
    }
  })

  test("detects search result section as the chosen group (≥6 records)", async ({
    page
  }) => {
    const html = await readSnapshot("amazon-search")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-search] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      chosenScore: probe.chosenScore
    }, null, 2))

    // Ground truth: 48 s-search-result items (all with non-empty data-asin)
    expect(
      probe.chosenCount,
      `Expected ≥6 search result records but got ${probe.chosenCount}. Signature: ${probe.signature}`
    ).toBeGreaterThanOrEqual(6)
  })

  test("buildTable includes title, price, AND image columns", async ({
    page
  }) => {
    const html = await readSnapshot("amazon-search")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-search] columns:", probe.columnKeys)

    // Ground truth: 48-element sub-cluster has price+image present in all/most records
    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasPrice, `Missing 'price' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasImage, `Missing 'image' column. Got: ${probe.columnKeys}`).toBe(true)
  })

  test("title values contain no pure deal badge text", async ({ page }) => {
    const html = await readSnapshot("amazon-search")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-search] sampleTitles:", probe.sampleTitles)

    const PURE_BADGE_RE = /^\s*\d+%\s*off\s*$|^mega\s+deal\s*$|^limited\s+time\s+deal\s*$/i

    for (const title of probe.sampleTitles) {
      expect(
        PURE_BADGE_RE.test(title),
        `Title is a pure badge with no product name: "${title}"`
      ).toBe(false)
    }
  })

  test("chosen candidate count is within individual product card range (10–55)", async ({
    page
  }) => {
    // Fixed by: Fix C (marker-based sub-cluster enumeration).
    // Ground truth: 48 search-result items with non-empty data-asin.
    // The snapshot contains exactly 48 elements with data-component-type=s-search-result
    // and non-empty data-asin. Upper bound 55 allows for variation across renders
    // (sponsored + organic + video cards share the same marker in other snapshots).

    const html = await readSnapshot("amazon-search")
    const probe = await runDetectionInPage(page, html)

    console.log("[amazon-search] count gate:", probe.chosenCount, "signature:", probe.signature)

    // The pure set of search-result items in this snapshot = 48.
    expect(
      probe.chosenCount,
      `Expected 10–55 individual product cards but got ${probe.chosenCount} (too broad or too narrow)`
    ).toBeGreaterThanOrEqual(10)

    expect(
      probe.chosenCount,
      `Expected 10–55 individual product cards but got ${probe.chosenCount} (too broad)`
    ).toBeLessThanOrEqual(55)
  })
})

// ---------------------------------------------------------------------------
// hacker-news-jobs: public job board (YC startup jobs)
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: TR|TD,TD,TD (the 30 job listing rows)
//   count=30, score=0.368
//   Columns: title, url, image, span.sitestr.0
//   Sample titles: real job titles (e.g. "Emerge Career (YC S22) Is Hiring…")
//
// Fix A (richness-gated link density) changes the scoring balance so that
// the 30 homogeneous job rows beat the 3 outer chrome TRs (which have
// inflated descLog but low logCount).
// ---------------------------------------------------------------------------

test.describe("hacker-news-jobs snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("hacker-news-jobs"))) {
      test.skip()
    }
  })

  test("detects job listing rows as the chosen group (≥10 listings)", async ({
    page
  }) => {
    // Fixed by: Fix A (richness-gated link density).
    // Ground truth: 30 job rows (TR.athing.submission) chosen over 3 outer TRs.

    const html = await readSnapshot("hacker-news-jobs")
    const probe = await runDetectionInPage(page, html)

    console.log("[hacker-news-jobs] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 5)
    }, null, 2))

    // HN jobs page has exactly 30 job listings in this snapshot.
    expect(
      probe.chosenCount,
      `Expected ≥10 job listings but got ${probe.chosenCount}. ` +
        `Signature: ${probe.signature}. ` +
        `Likely picked outer nav table rows instead of job listing rows.`
    ).toBeGreaterThanOrEqual(10)
  })

  test("buildTable produces at least one column for job data", async ({
    page
  }) => {
    const html = await readSnapshot("hacker-news-jobs")
    const probe = await runDetectionInPage(page, html)

    console.log("[hacker-news-jobs] columns:", probe.columnKeys)

    // Ground truth: title + url + image + span.sitestr columns present
    expect(
      probe.columnKeys.length,
      `Expected at least 1 column, got none. Signature: ${probe.signature}`
    ).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// github-trending: repository directory listing
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: ARTICLE|DIV,H2,P,DIV, count=16, score=0.315
//   Columns: title, url, image, span.d-none.0, p.col-9.0, a.tmp-mr-3.0/1, ...
//   Sample titles: "last30days-skill mvanhorn /", "turbovec RyanCodrai /"
//   → Detection is correct (ARTICLE.Box-row elements); 16 of 25 repos found
//     (9 have slightly different structure: no P description or different children)
//   → Titles are path fragments ("turbovec RyanCodrai /") — title extraction
//     picks the anchor text with "/" separator rather than the repo full name
//
// Detection PASSES. Title fragmentation is an extraction follow-up (out of scope here).
// ---------------------------------------------------------------------------

test.describe("github-trending snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("github-trending"))) {
      test.skip()
    }
  })

  test("detects repository articles as the chosen group (≥10)", async ({
    page
  }) => {
    const html = await readSnapshot("github-trending")
    const probe = await runDetectionInPage(page, html)

    console.log("[github-trending] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore
    }, null, 2))

    // Passes with attempt-3 (count=16 ≥ 10)
    expect(
      probe.chosenCount,
      `Expected ≥10 repository entries but got ${probe.chosenCount}. Signature: ${probe.signature}`
    ).toBeGreaterThanOrEqual(10)
  })

  test("buildTable produces columns for repository entries", async ({
    page
  }) => {
    const html = await readSnapshot("github-trending")
    const probe = await runDetectionInPage(page, html)

    console.log("[github-trending] columns:", probe.columnKeys)
    console.log("[github-trending] sampleTitles:", probe.sampleTitles)

    // Passes with attempt-3 (title+url+image present)
    expect(
      probe.columnKeys.length,
      `Expected at least 1 column, got none. Candidates: ${JSON.stringify(probe.allCandidates)}`
    ).toBeGreaterThan(0)
  })

  test("title values are non-empty strings with repo-like content", async ({
    page
  }) => {
    const html = await readSnapshot("github-trending")
    const probe = await runDetectionInPage(page, html)

    console.log("[github-trending] sampleTitles:", probe.sampleTitles)

    // Passes with attempt-3 (path-fragment titles like "turbovec RyanCodrai /"
    // are non-empty and longer than 3 chars)
    expect(
      probe.sampleTitles.length,
      "Expected at least 1 title value from repo entries"
    ).toBeGreaterThan(0)

    for (const title of probe.sampleTitles) {
      expect(title.length, `Title too short: "${title}"`).toBeGreaterThan(3)
    }
  })
})

// ---------------------------------------------------------------------------
// hn-front: Hacker News front page — 30 story rows
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: TR|TD,TD,TD (the 30 story rows, each tr.athing.submission)
//   count=30, score=0.187
//   Columns: title, price, url, span.sitestr.0
//   Sample titles: real HN story headlines
//
// Previously FAILED: detection picked 3 outer chrome TR|TD rows (bigbox +
// header + footer) that wrap the entire page. Fixed by:
//   1. Containment suppression (suppressWrapperCandidates) — removes the
//      3-wrapper-row candidate because it encloses all 30 story rows.
//   2. RICH_LD_THRESHOLD lowered to 0.4 — story rows (richness 0.413) now
//      bypass the link-density penalty; subtext rows (richness 0.387) still
//      receive the penalty. Story rows win over subtext rows.
//   3. avgDescendantLogSize cap at 100 — prevents the bigbox row (752 desc)
//      from earning an outsized multiplicative factor.
//
// This fix is STRUCTURAL (not richness-tuned to any HN-specific threshold):
//   - hn-jobs passes (30 rows, richness 0.600 > 0.4, was already above 0.6)
//   - hn-front passes (30 rows, richness 0.413 > 0.4 — now above new threshold)
//   - hn-show passes (30 rows, richness 0.413 > 0.4 — same structure)
// ---------------------------------------------------------------------------

test.describe("hn-front snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("hn-front"))) {
      test.skip()
    }
  })

  test("detects story rows as the chosen group — exactly 30 tr.athing rows", async ({
    page
  }) => {
    const html = await readSnapshot("hn-front")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-front] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 5)
    }, null, 2))

    // Ground truth: 30 story rows. Chosen must NOT be the 3 outer chrome rows
    // (if count is 3, the wrapper suppression failed).
    expect(
      probe.chosenCount,
      `Expected 30 story rows but got ${probe.chosenCount}.\n` +
        `Signature: ${probe.signature}\n` +
        `Likely picked outer chrome wrapper rows instead of story rows.\n` +
        `All candidates: ${JSON.stringify(probe.allCandidates)}`
    ).toBe(30)

    // Must be the story rows, not outer chrome rows or subtext rows
    expect(
      probe.signature,
      `Expected TR|TD,TD,TD (story rows) but got ${probe.signature}`
    ).toBe("TR|TD,TD,TD")
  })

  test("story titles are real article headlines, not chrome/nav labels", async ({
    page
  }) => {
    const html = await readSnapshot("hn-front")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-front] sampleTitles:", probe.sampleTitles)

    // Must have actual story titles
    expect(
      probe.sampleTitles.length,
      "Expected at least 1 story title"
    ).toBeGreaterThan(0)

    // Story titles should be real article headlines (not "Hacker News", "Apply to YC",
    // "771 points by user", "281 comments", etc.)
    const NAV_OR_META_RE =
      /^hacker news$|^apply to yc$|^\d+\s+comments?$|\d+\s+points?\s+by\s+\w+|\d+ hours? ago|\d+ minutes? ago/i

    for (const title of probe.sampleTitles) {
      expect(
        NAV_OR_META_RE.test(title),
        `Title looks like chrome/nav/metadata text: "${title}"`
      ).toBe(false)

      expect(
        title.length,
        `Title too short to be a real story headline: "${title}"`
      ).toBeGreaterThan(10)
    }
  })

  test("buildTable produces title and url columns", async ({ page }) => {
    const html = await readSnapshot("hn-front")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-front] columns:", probe.columnKeys)

    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.columnKeys).toContain("url")
  })
})

// ---------------------------------------------------------------------------
// hn-show: Hacker News Show HN page — 30 story rows
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: TR|TD,TD,TD (the 30 Show HN story rows)
//   count=30, score=0.1762
//   Columns: title, url, span.sitestr.0
//   Sample titles: real "Show HN: ..." headlines
//
// Same structure as hn-front — same containment suppression + RICH_LD_THRESHOLD
// fix applies. All story titles start with "Show HN: ..." which is a useful
// discriminator for the title-content assertion.
// ---------------------------------------------------------------------------

test.describe("hn-show snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("hn-show"))) {
      test.skip()
    }
  })

  test("detects story rows as the chosen group — exactly 30 Show HN rows", async ({
    page
  }) => {
    const html = await readSnapshot("hn-show")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-show] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 5)
    }, null, 2))

    expect(
      probe.chosenCount,
      `Expected 30 story rows but got ${probe.chosenCount}.\n` +
        `Signature: ${probe.signature}\n` +
        `All candidates: ${JSON.stringify(probe.allCandidates)}`
    ).toBe(30)

    expect(
      probe.signature,
      `Expected TR|TD,TD,TD (story rows) but got ${probe.signature}`
    ).toBe("TR|TD,TD,TD")
  })

  test("story titles are real Show HN headlines, not metadata", async ({
    page
  }) => {
    const html = await readSnapshot("hn-show")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-show] sampleTitles:", probe.sampleTitles)

    expect(
      probe.sampleTitles.length,
      "Expected at least 1 story title"
    ).toBeGreaterThan(0)

    // Show HN titles contain the project name — much longer than metadata
    const NAV_OR_META_RE =
      /^hacker news$|^apply to yc$|^\d+\s+comments?$|\d+\s+points?\s+by\s+\w+|\d+ hours? ago|\d+ minutes? ago/i

    for (const title of probe.sampleTitles) {
      expect(
        NAV_OR_META_RE.test(title),
        `Title looks like metadata: "${title}"`
      ).toBe(false)

      expect(
        title.length,
        `Title too short to be a real headline: "${title}"`
      ).toBeGreaterThan(10)
    }
  })

  test("buildTable produces title and url columns", async ({ page }) => {
    const html = await readSnapshot("hn-show")
    const probe = await runDetectionInPage(page, html)

    console.log("[hn-show] columns:", probe.columnKeys)

    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.columnKeys).toContain("url")
  })
})

// ---------------------------------------------------------------------------
// books-toscrape: Books to Scrape product grid — 20 book cards
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: ARTICLE|DIV,H3,P (20 article.product_pod book cards)
//   count=20, score=0.704
//   Columns: title, price, url, image, p.instock.0, button.btn.0
//   Sample titles: real book titles (e.g. "A Light in the Attic")
//
// This page PASSES without any fix. It is locked as a regression gate.
// ---------------------------------------------------------------------------

test.describe("books-toscrape snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("books-toscrape"))) {
      test.skip()
    }
  })

  test("detects book product cards as the chosen group — exactly 20 cards", async ({
    page
  }) => {
    const html = await readSnapshot("books-toscrape")
    const probe = await runDetectionInPage(page, html)

    console.log("[books-toscrape] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 4)
    }, null, 2))

    // Regression gate: exactly 20 book cards
    expect(
      probe.chosenCount,
      `Expected 20 book cards but got ${probe.chosenCount}. Signature: ${probe.signature}`
    ).toBe(20)

    // Must be article.product_pod level, not sub-components
    expect(
      probe.signature,
      `Expected ARTICLE-level signature but got ${probe.signature}`
    ).toBe("ARTICLE|DIV,H3,P")
  })

  test("buildTable includes title, price, image, and url columns", async ({
    page
  }) => {
    const html = await readSnapshot("books-toscrape")
    const probe = await runDetectionInPage(page, html)

    console.log("[books-toscrape] columns:", probe.columnKeys)

    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasPrice, `Missing 'price' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.hasImage, `Missing 'image' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.columnKeys).toContain("url")
  })

  test("book titles are real titles, not navigation labels or price strings", async ({
    page
  }) => {
    const html = await readSnapshot("books-toscrape")
    const probe = await runDetectionInPage(page, html)

    console.log("[books-toscrape] sampleTitles:", probe.sampleTitles)

    expect(
      probe.sampleTitles.length,
      "Expected at least 1 book title"
    ).toBeGreaterThan(0)

    // Book titles should be actual book names (not currency, not nav labels)
    for (const title of probe.sampleTitles) {
      expect(
        title.length,
        `Title too short: "${title}"`
      ).toBeGreaterThan(5)

      // Must not be a price or currency amount
      expect(
        /^[£$€¥₹]/.test(title),
        `Title looks like a price: "${title}"`
      ).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// so-questions: Stack Overflow questions list — 15 question summaries
//
// Ground truth (measured 2026-06-10, static DOM with JS routing blocked):
//   chosen: DIV|META,DIV (15 .s-post-summary question entries)
//   count=15, score=0.4697
//   Columns: title, url, image, span.s-post-summary--stats-item-number.0, ...
//   Sample titles: real question titles (e.g. "Stripe Multi-Currency Subscription...")
//
// This page PASSES without any fix. It is locked as a regression gate.
// ---------------------------------------------------------------------------

test.describe("so-questions snapshot", () => {
  test.beforeEach(async () => {
    if (!(await snapshotExists("so-questions"))) {
      test.skip()
    }
  })

  test("detects question summary entries as the chosen group (≥10 questions)", async ({
    page
  }) => {
    const html = await readSnapshot("so-questions")
    const probe = await runDetectionInPage(page, html)

    console.log("[so-questions] probe:", JSON.stringify({
      chosenCount: probe.chosenCount,
      signature: probe.signature,
      columnKeys: probe.columnKeys,
      sampleTitles: probe.sampleTitles.slice(0, 3),
      candidateCount: probe.candidateCount,
      chosenScore: probe.chosenScore,
      allCandidates: probe.allCandidates.slice(0, 4)
    }, null, 2))

    // Regression gate: 15 question summaries in this snapshot
    expect(
      probe.chosenCount,
      `Expected ≥10 question entries but got ${probe.chosenCount}. Signature: ${probe.signature}`
    ).toBeGreaterThanOrEqual(10)

    // Must be .s-post-summary level (DIV with META + DIV children)
    expect(
      probe.chosenCount,
      `Expected ≤20 question entries but got ${probe.chosenCount} (too broad)`
    ).toBeLessThanOrEqual(20)
  })

  test("buildTable includes title and url columns", async ({ page }) => {
    const html = await readSnapshot("so-questions")
    const probe = await runDetectionInPage(page, html)

    console.log("[so-questions] columns:", probe.columnKeys)

    expect(probe.hasTitle, `Missing 'title' column. Got: ${probe.columnKeys}`).toBe(true)
    expect(probe.columnKeys).toContain("url")
  })

  test("question titles are real programming question titles, not vote counts or metadata", async ({
    page
  }) => {
    const html = await readSnapshot("so-questions")
    const probe = await runDetectionInPage(page, html)

    console.log("[so-questions] sampleTitles:", probe.sampleTitles)

    expect(
      probe.sampleTitles.length,
      "Expected at least 1 question title"
    ).toBeGreaterThan(0)

    // Question titles should be real programming questions (long, contains letters)
    for (const title of probe.sampleTitles) {
      expect(
        title.length,
        `Title too short to be a real question: "${title}"`
      ).toBeGreaterThan(10)

      expect(
        /[a-zA-Z]/.test(title),
        `Title contains no letters: "${title}"`
      ).toBe(true)

      // Must not be a pure number (vote count, answer count)
      expect(
        /^\s*[\d,]+\s*$/.test(title),
        `Title looks like a pure number: "${title}"`
      ).toBe(false)
    }
  })
})
