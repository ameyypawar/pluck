/**
 * CandidatePicker — lists the ranked CandidateSummary[] returned by DETECT.
 *
 * Selecting a candidate sends HIGHLIGHT to the content script and triggers a
 * fresh PREVIEW. Renders nothing when there are no candidates.
 */

import type { CandidateSummary } from "~src/types/messages"

interface Props {
  candidates: CandidateSummary[]
  chosenIndex: number
  onChange: (index: number) => void
}

export function CandidatePicker({ candidates, chosenIndex, onChange }: Props) {
  if (candidates.length === 0) return null

  const chosen = candidates[chosenIndex]

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        {candidates.length} candidate{candidates.length !== 1 ? "s" : ""} found
      </p>
      <select
        value={chosenIndex}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full rounded border border-border bg-surface px-2 py-1.5 text-sm text-text focus:outline-none focus:ring-2 focus:ring-accent"
      >
        {candidates.map((c) => (
          <option key={c.index} value={c.index}>
            #{c.index + 1} — {c.signature} ({c.recordCount} records, score{" "}
            {c.score.toFixed(2)})
          </option>
        ))}
      </select>
      {chosen && (
        <p
          className="truncate text-xs text-muted"
          title={chosen.sampleText}
        >
          Sample: {chosen.sampleText || "(no text)"}
        </p>
      )}
    </div>
  )
}
