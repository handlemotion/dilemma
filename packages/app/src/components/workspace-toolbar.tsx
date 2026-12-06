import type { MenuAction } from '../../electron/ipc.ts'
import { KeyTools, MotionDisplayTools, PoseTools, ResetTools } from './animation-toolbar.tsx'
import { ToolTipGroup } from './tool-button.tsx'
import {
  CreateTools,
  EffectorTools,
  ExportTools,
  HistoryTools,
  TransformTools,
} from './transform-tools.tsx'

/** Left to right: manipulate, create, animate, then history and export. */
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
        <EffectorTools />
        <CreateTools run={run} />
        <KeyTools run={run} />
        <PoseTools />
        <ResetTools />
        <MotionDisplayTools />
        <HistoryTools run={run} />
        <ExportTools run={run} />
      </ToolTipGroup>
    </div>
  )
}
