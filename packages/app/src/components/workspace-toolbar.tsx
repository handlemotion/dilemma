import type { MenuAction } from '../../electron/ipc.ts'
import { AnimationTools } from './animation-toolbar.tsx'
import { ProjectTools, ViewportTransformTools } from './transform-tools.tsx'

export function WorkspaceToolbar({ run }: { run(action: MenuAction): void }) {
  return (
    <div
      data-animation-tools
      role="toolbar"
      aria-label="Workspace tools"
      className="workspace-tools col-span-full row-start-2 flex h-9 min-w-0 items-center justify-start overflow-x-auto border-b border-line bg-panel px-2"
    >
      <ProjectTools run={run} />
      <ViewportTransformTools />
      <AnimationTools />
    </div>
  )
}
