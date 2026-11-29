import { bridge } from '../bridge.ts'
import { useUi } from '../ui-store.ts'

export function ProjectTitleBar() {
  const path = useUi((s) => s.projectPath)
  const dirty = useUi((s) => s.projectDirty)
  const title = path?.split(/[/\\]/).at(-1) || 'Untitled'

  return (
    <header className="drag-region relative col-span-full row-start-1 flex min-w-0 items-center justify-center border-b border-line bg-workspace-header text-xs text-muted">
      <div
        className="flex min-w-0 max-w-[min(60vw,32rem)] items-center gap-1.5 px-2"
        title={path ?? title}
      >
        <span className="truncate font-medium">{title}</span>
        <span
          className={`size-1.5 shrink-0 rounded-full ${dirty ? 'bg-accent' : 'bg-faint'}`}
          role="img"
          aria-label={dirty ? 'Unsaved changes' : 'No unsaved changes'}
          title={dirty ? 'Unsaved changes' : 'No unsaved changes'}
        />
      </div>
      {!bridge && <WindowControls />}
    </header>
  )
}

function WindowControls() {
  return (
    <div aria-hidden="true" className="absolute inset-y-0 left-3 flex items-center gap-2">
      <span className="size-3 rounded-full bg-[#ff5f57]" />
      <span className="size-3 rounded-full bg-[#febc2e]" />
      <span className="size-3 rounded-full bg-[#28c840]" />
    </div>
  )
}
