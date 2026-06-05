/**
 * DetectionStatus — shows the current detect/idle/empty state to the user.
 *
 * Candidate selection is handled separately by CandidatePicker.
 */

type PanelState =
  | "idle"
  | "detecting"
  | "empty"
  | "preview"
  | "harvesting"
  | "exporting"
  | "done"

interface Props {
  state: PanelState
}

export function DetectionStatus({ state }: Props) {
  if (state === "idle") {
    return (
      <p className="text-sm text-muted">
        Open a page with a list or grid, then click{" "}
        <strong className="font-medium text-text">Detect list</strong>.
      </p>
    )
  }

  if (state === "detecting") {
    return (
      <p className="animate-pulse text-sm text-muted">Detecting records…</p>
    )
  }

  if (state === "empty") {
    return (
      <p className="text-sm text-muted">
        No repeating list detected on this page. Try scrolling down to load
        more items, then re-detect.
      </p>
    )
  }

  return null
}
