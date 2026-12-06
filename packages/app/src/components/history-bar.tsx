import { useState } from 'react'
import { editor, useEditorState } from '../editor.ts'
import { useUi } from '../ui-store.ts'

/**
 * The command log as one segmented bar. Each segment is a step; filled ones are
 * applied. Hover a segment to read the step, click it to go back or forward to it.
 */
export function HistoryBar() {
  const { steps, current } = useEditorState((state) => state.history)
  const [hovered, setHovered] = useState<number | null>(null)

  function jump(index: number) {
    const ui = useUi.getState()
    if (ui.transformDraft) return
    ui.setPlaying(false)
    // Clicking the current step's segment undoes it; any other goes to just after it.
    editor.jump(index + 1 === current ? index : index + 1)
  }

  const label =
    hovered === null
      ? steps.length
        ? `${current} of ${steps.length} steps`
        : 'No edits yet'
      : `${hovered + 1}. ${steps[hovered]}${hovered >= current ? ' (undone)' : ''}`

  return (
    <div
      role="group"
      aria-label="Edit history"
      className="relative flex min-w-40 grow basis-48 items-center gap-2 px-2"
    >
      <div
        className="flex h-2.5 grow items-stretch gap-px overflow-hidden rounded-sm bg-line"
        onPointerLeave={() => setHovered(null)}
      >
        {steps.length === 0 ? (
          <div className="grow" />
        ) : (
          steps.map((step, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Go to step ${index + 1}: ${step}`}
              aria-current={index === current - 1 ? 'step' : undefined}
              title={`${index + 1}. ${step}`}
              className={`min-w-0.5 grow basis-0 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${
                index < current
                  ? index === current - 1
                    ? 'bg-action-history'
                    : 'bg-action-history/55 hover:bg-action-history'
                  : 'bg-control hover:bg-faint/40'
              }`}
              onPointerEnter={() => setHovered(index)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              onClick={() => jump(index)}
            />
          ))
        )}
      </div>
      <span
        aria-live="polite"
        className="w-56 shrink-0 truncate text-muted tabular-nums"
        title={label}
      >
        {label}
      </span>
    </div>
  )
}
