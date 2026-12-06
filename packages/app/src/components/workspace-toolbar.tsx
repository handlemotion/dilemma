import type { MenuAction } from '../../electron/ipc.ts'
import { ToolTipGroup } from './tool-button.tsx'
import { CreateTools, ExportTools, HistoryTools, TransformTools } from './transform-tools.tsx'

/**
 * Left to right: manipulate, create, then history and export. Animation tools live in the
 * bar above the timeline.
 */
export function WorkspaceToolbar({ run }: { run(action: MenuAction): void }) {
  return (
    <div
      data-animation-tools
      role="toolbar"
      aria-label="Workspace tools"
      className="workspace-tools col-span-full row-start-2 flex min-w-0 items-center overflow-x-auto border-b border-line bg-panel px-2"
    >
      <ToolTipGroup>
        <TransformTools />
        <CreateTools run={run} />
        <HistoryTools run={run} />
        <ExportTools run={run} />
      </ToolTipGroup>
    </div>
  )
}
