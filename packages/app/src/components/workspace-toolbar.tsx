import type { MenuAction } from '../../electron/ipc.ts'
import { AnimationTools } from './animation-toolbar.tsx'
import { ProjectTools, ViewportTransformTools } from './transform-tools.tsx'

export function WorkspaceToolbar({ run }: { run(action: MenuAction): void }) {
  return (
    <div
      data-animation-tools
      role="toolbar"
      aria-label="Workspace tools"
      className="workspace-tools flex min-w-0 items-center gap-0.5 overflow-x-auto border-t border-line bg-shell px-2 [scrollbar-width:thin]"
    >
      <ProjectTools run={run} />
      <ViewportTransformTools />
      <AnimationTools />
    </div>
  )
}
