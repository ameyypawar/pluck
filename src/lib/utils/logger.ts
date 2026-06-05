/**
 * Minimal dev-gated logger for ListPick.
 *
 * Logs are compiled away in production builds — the condition on
 * `process.env.NODE_ENV` lets bundlers (esbuild/webpack) eliminate the calls
 * via dead-code elimination when NODE_ENV === "production".
 *
 * Usage:
 *   import { logger } from "~src/lib/utils/logger"
 *   logger.log("detected", count, "candidates")
 *   logger.warn("no records found")
 *   logger.error("message handler threw", err)
 */

const IS_DEV = process.env.NODE_ENV !== "production"
const PREFIX = "[ListPick]"

export const logger = {
  log(...args: unknown[]): void {
    if (IS_DEV) console.log(PREFIX, ...args)
  },
  warn(...args: unknown[]): void {
    if (IS_DEV) console.warn(PREFIX, ...args)
  },
  error(...args: unknown[]): void {
    // Errors surface in both dev and prod so they appear in chrome://extensions
    // diagnostics without spamming normal logs.
    console.error(PREFIX, ...args)
  }
}
