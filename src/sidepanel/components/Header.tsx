/**
 * Header — panel title with optional re-detect action.
 */

interface Props {
  onRedetect?: () => void
  onReset?: () => void
  showReset: boolean
}

export function Header({ onRedetect, onReset, showReset }: Props) {
  return (
    <header className="mb-4 flex items-center justify-between">
      <h1 className="text-base font-semibold tracking-tight text-text">ListPick</h1>
      <div className="flex items-center gap-3">
        {onRedetect && (
          <button
            onClick={onRedetect}
            className="text-xs text-accent underline hover:text-accent-hover"
          >
            Re-detect
          </button>
        )}
        {showReset && onReset && (
          <button
            onClick={onReset}
            className="text-xs text-muted underline hover:text-text"
          >
            Reset
          </button>
        )}
      </div>
    </header>
  )
}
