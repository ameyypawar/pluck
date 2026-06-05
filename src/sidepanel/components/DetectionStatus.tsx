/**
 * DetectionStatus — shows the current detect/idle/empty state to the user.
 */

import type { CandidateSummary } from "~src/types/messages"

interface Props {
  state: "idle" | "detecting" | "empty" | "preview" | "exporting" | "done"
  candidates: CandidateSummary[]
  chosenIndex: number
  onCandidateChange: (index: number) => void
}

export function DetectionStatus({
  state,
  candidates,
  chosenIndex,
  onCandidateChange
}: Props) {
  if (state === "idle") {
    return (
      <p className="text-sm text-muted">
        Open a page with a list or grid, then click <strong>Detect</strong>.
      </p>
    )
  }

  if (state === "detecting") {
    return <p className="text-sm text-muted animate-pulse">Detecting records…</p>
  }

  if (state === "empty") {
    return (
      <p className="text-sm text-muted">
        No repeating list detected on this page. Try scrolling down to load more
        items, then detect again.
      </p>
    )
  }

  if (candidates.length === 0) return null

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        {candidates.length} candidate{candidates.length !== 1 ? "s" : ""} found.
      </p>
      <select
        value={chosenIndex}
        onChange={(e) => onCandidateChange(Number(e.target.value))}
        className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text focus:outline-none focus:ring-2 focus:ring-accent"
      >
        {candidates.map((c) => (
          <option key={c.index} value={c.index}>
            #{c.index + 1} — {c.signature} ({c.recordCount} records, score{" "}
            {c.score.toFixed(2)})
          </option>
        ))}
      </select>
      {candidates[chosenIndex] && (
        <p className="truncate text-xs text-muted" title={candidates[chosenIndex].sampleText}>
          Preview: {candidates[chosenIndex].sampleText || "(no text)"}
        </p>
      )}
    </div>
  )
}
