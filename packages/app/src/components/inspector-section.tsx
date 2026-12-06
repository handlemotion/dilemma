import { useId, type ReactNode } from 'react'
import { Icon } from '../icons/central.tsx'
import { useUi } from '../ui-store.ts'
import { PANEL_ROW_HEIGHT } from './panel-header.tsx'

export function InspectorSection({
  id,
  title,
  summary,
  defaultExpanded,
  children,
}: {
  id: string
  title: string
  summary?: string | undefined
  defaultExpanded: boolean
  children: ReactNode
}) {
  const railId = useId()
  const propertiesId = useId()
  const expanded = useUi((state) => state.inspectorExpansion[id] ?? defaultExpanded)
  return (
    <article aria-labelledby={railId} className="border-b border-line">
      {/* The header stays at the top of the panel while its properties scroll under it. */}
      <h2 className="sticky top-0 z-10 bg-panel">
        <button
          id={railId}
          type="button"
          aria-expanded={expanded}
          aria-controls={propertiesId}
          className="group flex w-full items-center gap-1.5 px-[7px] text-left transition-colors duration-150 ease-out hover:bg-control"
          style={{ height: PANEL_ROW_HEIGHT }}
          onClick={() => useUi.getState().setInspectorExpanded(id, !expanded)}
        >
          <Icon
            name="chevronRight"
            size={14}
            className="shrink-0 text-muted transition-[rotate] duration-150 ease-out group-aria-expanded:rotate-90 motion-reduce:transition-none"
          />
          <span className="min-w-0 flex-1 truncate font-semibold" title={title}>
            {title}
          </span>
          {summary && (
            <span className="max-w-2/5 truncate text-[11px] text-muted" title={summary}>
              {summary}
            </span>
          )}
        </button>
      </h2>
      <div id={propertiesId} hidden={!expanded}>
        {expanded && children}
      </div>
    </article>
  )
}
