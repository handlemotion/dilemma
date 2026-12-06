import { useUi } from '../ui-store.ts'
import { HistoryBar } from './history-bar.tsx'

export function StatusBar() {
  const error = useUi((s) => s.error)
  const unkeyed = useUi((s) => s.unkeyedTransforms.length > 0)
  return (
    <footer
      data-timeline-footer
      className="col-span-full flex min-w-0 items-center gap-3 border-t border-line bg-panel px-2"
    >
      <HistoryBar />
      {unkeyed && (
        <span role="status" className="text-xs text-amber-800" title="Press S to key these edits">
          Unkeyed
        </span>
      )}
      {error && (
        <div className="flex min-w-0 items-center gap-1">
          <p role="alert" className="truncate text-red-800" title={error}>
            {error}
          </p>
          <button
            className="shell-icon"
            aria-label="Dismiss error"
            title="Dismiss error"
            onClick={() => useUi.getState().setError(null)}
          >
            ×
          </button>
        </div>
      )}
    </footer>
  )
}
