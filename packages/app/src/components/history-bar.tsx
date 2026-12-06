import { useEffect, useRef, useSyncExternalStore } from 'react'
import { editor } from '../editor.ts'
import { useUi } from '../ui-store.ts'

function preview(index: number | null) {
  const ui = useUi.getState()
  if (index !== null && (ui.playing || ui.transformDraft || ui.curveDraft)) return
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
      className="flex h-5 w-3/5 min-w-0 items-stretch gap-px overflow-x-auto [scrollbar-width:none]"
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
          className={`flex min-w-1.5 grow basis-0 items-center outline-offset-[-2px] before:h-[6px] before:w-full first:before:rounded-s-sm last:before:rounded-e-sm hover:brightness-75 focus-visible:outline-2 ${steps.length === 0 ? 'before:bg-line' : index === current ? 'before:bg-action-history' : index < current ? 'before:bg-action-history/55' : 'before:bg-control'}`}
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
