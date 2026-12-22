import { ActionIcon } from '../icons/action.tsx'
import { useUi } from '../ui-store.ts'

/** Unkeyed edits and the last error, shown in the timeline footer. */
export function TimelineStatus() {
  const error = useUi((s) => s.error)
  const unkeyed = useUi((s) => s.unkeyedTransforms.length > 0)
  if (!error && !unkeyed) return null
  return (
    <div className="flex min-w-0 shrink items-center gap-3 px-2">
      {unkeyed && (
        <span role="status" className="text-xs text-notice" title="Press S to key these edits">
          Unkeyed
        </span>
      )}
      {error && (
        <div className="flex min-w-0 items-center gap-1">
          <p role="alert" className="truncate text-red-300" title={error}>
            {error}
          </p>
          <button
            type="button"
            className="shell-icon size-5 rounded-sm p-0"
            aria-label="Dismiss error"
            title="Dismiss error"
            onClick={() => useUi.getState().setError(null)}
          >
            <ActionIcon name="dismiss" size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
