import { useEffect, useRef, useSyncExternalStore } from 'react'
import { editor } from '../editor.ts'
import { useUi } from '../ui-store.ts'

function preview(index: number | null) {
  const ui = useUi.getState()
  if (index !== null && (ui.transformDraft || ui.curveDraft)) return
  useUi.setState({ historyPreview: index })
}

const subscribe = editor.subscribe.bind(editor)
const readHistory = () => editor.getState().history

export function HistoryBar() {
  const { steps, current } = useSyncExternalStore(subscribe, readHistory, readHistory)
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    active.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [current])
  useEffect(() => () => preview(null), [])

  return (
    <div
      role="group"
      aria-label="Edit history"
      className="flex h-6 min-w-40 grow basis-48 items-stretch gap-px overflow-x-auto rounded-sm bg-line"
      onPointerLeave={() => preview(null)}
    >
      {['Initial state', ...steps].map((label, index) => (
        <button
          key={index}
          ref={index === current ? active : null}
          type="button"
          aria-label={`Go to step ${index}: ${label}`}
          aria-current={index === current ? 'step' : undefined}
          title={`${index}. ${label}`}
          className={`min-w-1.5 grow basis-0 outline-offset-[-2px] hover:brightness-75 focus-visible:outline-2 ${steps.length === 0 ? 'bg-line' : index === current ? 'bg-action-history' : index < current ? 'bg-action-history/55' : 'bg-control'}`}
          onPointerEnter={() => preview(index)}
          onFocus={() => preview(index)}
          onBlur={() => preview(null)}
          onClick={() => {
            if (useUi.getState().transformDraft) return
            useUi.getState().setPlaying(false)
            preview(null)
            editor.jump(index)
          }}
        />
      ))}
    </div>
  )
}
