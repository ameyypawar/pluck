/**
 * ExportButton — triggers CSV export when an ExtractionTable is available.
 */

interface Props {
  disabled: boolean
  exporting: boolean
  rowCount: number
  onExport: () => void
}

export function ExportButton({ disabled, exporting, rowCount, onExport }: Props) {
  return (
    <button
      onClick={onExport}
      disabled={disabled || exporting}
      className="w-full rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      {exporting
        ? "Exporting…"
        : rowCount > 0
          ? `Export ${rowCount} rows as CSV`
          : "Export as CSV"}
    </button>
  )
}
