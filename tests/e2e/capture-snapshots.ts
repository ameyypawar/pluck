/**
 * Snapshot capture script — run via: pnpm capture:snapshots
 *
 * Navigates to real listing pages in a visible Chromium browser, waits for
 * full rendering (networkidle + lazy-content scroll), and saves the rendered
 * DOM (document.documentElement.outerHTML) to tests/e2e/snapshots/<name>.html.
 *
 * Each snapshot is a static HTML fixture that can be loaded into Playwright
 * via page.setContent() for deterministic, offline detection testing.
 *
 * Usage:
 *   pnpm capture:snapshots
 *   pnpm capture:snapshots amazon-deals   # capture only one snapshot by name
 *
 * Human fallback: if a page blocks automation (bot challenge, geo-redirect),
 * the script reports clearly and skips. A human can then open the URL manually,
 * save the rendered HTML (Ctrl+S → Webpage, Complete), and drop it into
 * tests/e2e/snapshots/<name>.html.
 */

import fs from "node:fs/promises"
import path from "node:path"

import { chromium } from "playwright"

const SNAPSHOTS_DIR = path.join(__dirname, "snapshots")

interface SnapshotTarget {
  name: string
  url: string
  description: string
  /** Optional extra wait after networkidle, in ms */
  extraWaitMs?: number
  /** Whether to scroll to trigger lazy-loaded content */
  scrollToLoad?: boolean
  /** CSS selector to wait for before capturing (indicates page is populated) */
  waitForSelector?: string
}

const TARGETS: SnapshotTarget[] = [
  {
    name: "amazon-deals",
    url: "https://www.amazon.in/events/deals",
    description: "Amazon.in deals grid — product cards with title+price+image",
    scrollToLoad: true,
    extraWaitMs: 3000,
    waitForSelector: "[data-component-type='s-search-result'], .a-section.dealContainer, [data-deal-id], .octopus-dlp-asin-section"
  },
  {
    name: "amazon-search",
    url: "https://www.amazon.in/s?k=watches",
    description: "Amazon.in search results — standard product card grid",
    scrollToLoad: true,
    extraWaitMs: 2000,
    waitForSelector: "[data-component-type='s-search-result']"
  },
  {
    name: "hacker-news-jobs",
    url: "https://news.ycombinator.com/jobs",
    description: "Hacker News job listings — public job board, no bot-check",
    scrollToLoad: false,
    extraWaitMs: 500,
    waitForSelector: ".athing"
  },
  {
    name: "hn-front",
    url: "https://news.ycombinator.com/news",
    description: "Hacker News front page — 30 story rows (tr.athing)",
    scrollToLoad: false,
    extraWaitMs: 500,
    waitForSelector: "tr.athing"
  },
  {
    name: "hn-show",
    url: "https://news.ycombinator.com/show",
    description: "Hacker News Show HN — 30 story rows (tr.athing)",
    scrollToLoad: false,
    extraWaitMs: 500,
    waitForSelector: "tr.athing"
  },
  {
    name: "books-toscrape",
    url: "https://books.toscrape.com/",
    description: "Books to Scrape — 20 article.product_pod book cards",
    scrollToLoad: false,
    extraWaitMs: 1000,
    waitForSelector: "article.product_pod"
  },
  {
    name: "so-questions",
    url: "https://stackoverflow.com/questions",
    description: "Stack Overflow questions list — .s-post-summary entries",
    scrollToLoad: false,
    extraWaitMs: 1000,
    waitForSelector: ".s-post-summary"
  },
  {
    name: "github-trending",
    url: "https://github.com/trending",
    description: "GitHub trending repositories — structured list of repos",
    scrollToLoad: false,
    extraWaitMs: 1000,
    waitForSelector: "article.Box-row"
  }
]

/**
 * Scrolls the page incrementally to trigger lazy-loaded images and cards.
 * Uses multiple passes to ensure grids with intersection-observer lazy loading
 * are fully populated.
 *
 * NOTE: page.evaluate() strings must not reference outer TypeScript-compiled
 * helpers because esbuild emits __name() calls that conflict with Playwright's
 * internal utility script. Use raw string-based evaluate for scroll logic.
 */
async function triggerLazyLoad(page: import("playwright").Page): Promise<void> {
  // Three scroll passes: slow incremental scroll then back to top
  for (let pass = 0; pass < 3; pass++) {
    // Use a string-based evaluate to avoid esbuild's __name helper injection
    await page.evaluate(`
      (function scrollPage() {
        return new Promise(function(resolve) {
          var totalHeight = document.documentElement.scrollHeight;
          var step = Math.floor(window.innerHeight * 0.8);
          var current = 0;
          function doStep() {
            if (current >= totalHeight) {
              window.scrollTo(0, 0);
              resolve(undefined);
              return;
            }
            window.scrollTo(0, current);
            current += step;
            setTimeout(doStep, 200);
          }
          doStep();
        });
      })()
    `)
    await page.waitForTimeout(800)
  }
}

async function captureSnapshot(
  target: SnapshotTarget,
  browser: import("playwright").Browser
): Promise<{ success: boolean; reason?: string }> {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    viewport: { width: 1440, height: 900 },
    locale: "en-IN",
    extraHTTPHeaders: {
      "Accept-Language": "en-IN,en;q=0.9"
    }
  })
  const page = await context.newPage()

  try {
    console.log(`  Navigating to: ${target.url}`)

    const response = await page.goto(target.url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000
    })

    if (!response) {
      await context.close()
      return { success: false, reason: "No response from page" }
    }

    // Check for bot-challenge / CAPTCHA indicators
    const title = await page.title()
    const isCaptcha =
      /captcha|robot|unusual traffic|access denied|automated|bot check/i.test(
        title
      )
    if (isCaptcha) {
      await context.close()
      return {
        success: false,
        reason: `Bot/CAPTCHA challenge detected (page title: "${title}")`
      }
    }

    // Wait for the content-indicating selector
    if (target.waitForSelector) {
      try {
        await page.waitForSelector(target.waitForSelector, {
          timeout: 15_000,
          state: "attached"
        })
        console.log(`  Content selector found: ${target.waitForSelector}`)
      } catch {
        // Selector not found — could be a bot wall or page restructure
        const currentTitle = await page.title()
        const currentUrl = page.url()
        console.warn(`  WARNING: selector not found. Title: "${currentTitle}", URL: ${currentUrl}`)
        // Still attempt capture — the DOM may be useful for diagnosis
      }
    }

    // Try to reach networkidle (some sites never reach it; cap with a short timeout)
    try {
      await page.waitForLoadState("networkidle", { timeout: 10_000 })
    } catch {
      // networkidle timeout is OK — most real sites don't reach it
      console.log("  networkidle timeout (normal for dynamic sites), proceeding")
    }

    // Trigger lazy-load if requested
    if (target.scrollToLoad) {
      console.log("  Scrolling to trigger lazy-loaded content...")
      await triggerLazyLoad(page)
    }

    // Extra settle time
    if (target.extraWaitMs && target.extraWaitMs > 0) {
      await page.waitForTimeout(target.extraWaitMs)
    }

    // Capture the rendered DOM (string form avoids esbuild __name injection)
    const html = await page.evaluate(`document.documentElement.outerHTML`)

    // Final sanity: must have some product-ish content
    const bodyLength = html.length
    console.log(`  Captured ${Math.round(bodyLength / 1024)} KB of HTML`)

    if (bodyLength < 10_000) {
      await context.close()
      return {
        success: false,
        reason: `HTML too small (${bodyLength} bytes) — likely a bot wall or redirect`
      }
    }

    const outPath = path.join(SNAPSHOTS_DIR, `${target.name}.html`)
    await fs.writeFile(outPath, html, "utf8")
    console.log(`  Saved: ${outPath}`)

    await context.close()
    return { success: true }
  } catch (err) {
    await context.close().catch(() => {})
    return {
      success: false,
      reason: String(err instanceof Error ? err.message : err)
    }
  }
}

async function main(): Promise<void> {
  await fs.mkdir(SNAPSHOTS_DIR, { recursive: true })

  // Optional: filter to a specific snapshot by name argument
  const filterName = process.argv[2]
  const targets = filterName
    ? TARGETS.filter((t) => t.name === filterName)
    : TARGETS

  if (targets.length === 0) {
    console.error(`No snapshot target found with name: ${filterName}`)
    console.error(`Available: ${TARGETS.map((t) => t.name).join(", ")}`)
    process.exit(1)
  }

  // Launch headed Chromium — needed to bypass some bot detection
  // (headless: false triggers normal Chrome UA / window behaviour)
  const browser = await chromium.launch({
    headless: false,
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox"
    ]
  })

  const results: Array<{ name: string; success: boolean; reason?: string }> = []

  for (const target of targets) {
    console.log(`\nCapturing: ${target.name}`)
    console.log(`  ${target.description}`)
    const result = await captureSnapshot(target, browser)
    results.push({ name: target.name, ...result })
    if (result.success) {
      console.log(`  OK`)
    } else {
      console.error(`  FAILED: ${result.reason}`)
    }
  }

  await browser.close()

  // Summary report
  console.log("\n--- Snapshot Capture Results ---")
  for (const r of results) {
    const status = r.success ? "OK" : "FAILED"
    console.log(`  ${status}  ${r.name}${r.reason ? ` — ${r.reason}` : ""}`)
  }

  const failed = results.filter((r) => !r.success)
  if (failed.length > 0) {
    console.log(
      "\nFailed snapshots need a human to capture manually:\n" +
        failed
          .map((r) => {
            const t = TARGETS.find((t) => t.name === r.name)!
            return `  ${r.name}: ${t.url}\n    Reason: ${r.reason}`
          })
          .join("\n")
    )
    console.log(
      "\nManual capture steps:\n" +
        "  1. Open the URL in Chrome\n" +
        "  2. Wait for the page to fully load\n" +
        "  3. Open DevTools Console and run:\n" +
        '       copy(document.documentElement.outerHTML)\n' +
        "  4. Paste into tests/e2e/snapshots/<name>.html"
    )
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
