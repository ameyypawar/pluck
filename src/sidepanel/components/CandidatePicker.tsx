/**
 * CandidatePicker — lists the ranked CandidateSummary[] returned by DETECT.
 *
 * Selecting a candidate sends HIGHLIGHT to the content script and triggers a
 * fresh PREVIEW. Renders nothing when there are no candidates.
 *
 * Label format: "{N} items · field1, field2, field3 · e.g. "{contentSample}""
 * Score and raw signature are demoted to the <option title=> tooltip so the
 * visible label shows human-readable content instead of internal identifiers.
 */

import type { CandidateSummary } from "~src/types/messages"

interface Props {
  candidates: CandidateSummary[]
  chosenIndex: number
  onChange: (index: number) => void
}

/**
 * Builds the human-readable label for a candidate option.
 * Format: "10 items · title, price, image · e.g. "Seiko Men's Collection...""
 */
function buildLabel(c: CandidateSummary): string {
  const itemWord = c.recordCount === 1 ? "item" : "items"
  const fieldsStr =
    c.fields.length > 0
      ? c.fields.slice(0, 3).join(", ")
      : c.signature

  const sample = c.contentSample
    ? `e.g. "${c.contentSample.slice(0, 50)}"`
    : ""

  const parts = [`${c.recordCount} ${itemWord}`, fieldsStr]
  if (sample) parts.push(sample)
  return parts.join(" · ")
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
          <option
            key={c.index}
            value={c.index}
            title={`${c.signature} · score ${c.score.toFixed(2)}`}
          >
            #{c.index + 1} — {buildLabel(c)}
          </option>
        ))}
      </select>
      {chosen && (
        <p
          className="truncate text-xs text-muted"
          title={chosen.contentSample || chosen.sampleText}
        >
          {chosen.contentSample || chosen.sampleText || "(no text)"}
        </p>
      )}
    </div>
  )
}
