import { useUi } from '../ui-store.ts'

/** Unkeyed edits and the last error, shown in the timeline footer. */
export function TimelineStatus() {
  const error = useUi((s) => s.error)
  const unkeyed = useUi((s) => s.unkeyedTransforms.length > 0)
  if (!error && !unkeyed) return null
  return (
    <div className="flex min-w-0 shrink items-center gap-3 px-2">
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
    </div>
  )
}
