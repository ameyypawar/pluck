/**
 * PreviewTable — renders the first N rows of an ExtractionTable.
 *
 * Columns truncate at a max-width with a title tooltip for full text.
 * Even/odd row banding for readability.
 */

import type { ExtractionTable } from "~src/lib/extraction/types"

interface Props {
  table: ExtractionTable
}

export function PreviewTable({ table }: Props) {
  if (table.columns.length === 0) {
    return (
      <p className="text-xs text-muted">
        No extractable columns found in the selected records.
      </p>
    )
  }

  return (
    <div className="overflow-auto rounded border border-border">
      <table className="w-full min-w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-surface-2">
          <tr>
            {table.columns.map((col) => (
              <th
                key={col.key}
                className="max-w-[160px] truncate border-b border-border px-2 py-1.5 text-left font-medium text-text"
                title={col.key}
              >
                {col.key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr
              key={i}
              className={i % 2 === 0 ? "bg-surface" : "bg-surface-2"}
            >
              {table.columns.map((col) => (
                <td
                  key={col.key}
                  className="max-w-[160px] truncate border-b border-border px-2 py-1 text-text"
                  title={row[col.key] ?? ""}
                >
                  {row[col.key] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
