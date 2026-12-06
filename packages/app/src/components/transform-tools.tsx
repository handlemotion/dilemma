import { Menu } from '@base-ui/react/menu'
import type { TransformMode } from '@dilemma/view'
import type { MenuAction } from '../../electron/ipc.ts'
import { addPrimitive } from '../actions.ts'
import { addEffectorContact, pinSelection, toggleEffectorPin } from '../animation.ts'
import { bridge } from '../bridge.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { useUi } from '../ui-store.ts'
import { RigReviewTool } from './rig-review.tsx'
import { ToolButton, ToolTip } from './tool-button.tsx'
import type { ToolDemoName } from './tool-demos.tsx'

interface TransformTool {
  mode: TransformMode
  label: string
  shortcut: string
  icon: ActionIconName
  demo: ToolDemoName
}

export const transformTools = [
  { mode: 'translate', label: 'Move', shortcut: 'w', icon: 'move', demo: 'move' },
  { mode: 'rotate', label: 'Rotate', shortcut: 'e', icon: 'rotate', demo: 'rotate' },
  { mode: 'scale', label: 'Scale', shortcut: 'r', icon: 'scale', demo: 'scale' },
] as const satisfies readonly TransformTool[]

export function TransformTools() {
  const mode = useUi((s) => s.transformMode)
  return (
    <div role="group" aria-label="Transform modes" data-object-tools>
      {transformTools.map((tool) => (
        <ToolButton
          key={tool.mode}
          label={tool.label}
          shortcut={tool.shortcut.toUpperCase()}
          icon={tool.icon}
          demo={tool.demo}
          pressed={mode === tool.mode}
          onClick={() => useUi.getState().setTransformMode(tool.mode)}
        />
      ))}
    </div>
  )
}

export function EffectorTools() {
  const pin = useEditorState(() => pinSelection())
  const drafting = useUi((s) => Boolean(s.transformDraft || s.rigSetup))
  const needsEffector = pin ? undefined : 'Select a hand or foot'
  return (
    <div role="group" aria-label="Effectors">
      <ToolButton
        label="Pin Effector"
        tip={pin?.pinned ? 'Unpin Effector' : 'Pin Effector'}
        hint={needsEffector}
        demo="pinEffector"
        icon="pinEffector"
        pressed={Boolean(pin?.pinned)}
        disabled={!pin || drafting}
        onClick={toggleEffectorPin}
      />
      <ToolButton
        label="Add Contact"
        hint={needsEffector}
        icon="addContact"
        disabled={!pin || drafting}
        onClick={addEffectorContact}
      />
    </div>
  )
}

export function CreateTools({ run }: { run(action: MenuAction): void }) {
  const loading = useUi((s) => Boolean(s.loading))
  return (
    <div role="group" aria-label="Create object" data-object-tools>
      <ToolButton
        label="Import Character"
        icon="importCharacter"
        disabled={loading}
        onClick={() => run('open')}
      />
      <RigReviewTool />
      <ToolButton
        label="Add Cube"
        icon="cube"
        disabled={loading}
        onClick={() => addPrimitive('cube')}
      />
      <ToolButton
        label="Add Sphere"
        icon="sphere"
        disabled={loading}
        onClick={() => addPrimitive('sphere')}
      />
    </div>
  )
}

export function HistoryTools({ run }: { run(action: MenuAction): void }) {
  const { canUndo, canRedo } = useEditorState()
  const poseUndo = useUi((s) => s.poseUndo.length > 0)
  const poseRedo = useUi((s) => s.poseRedo.length > 0)
  const mac = bridge?.platform === 'darwin' || (!bridge && navigator.platform.startsWith('Mac'))
  return (
    <div role="group" aria-label="History">
      <ToolButton
        label="Undo"
        shortcut={mac ? '⌘Z' : 'Ctrl+Z'}
        keys={mac ? 'Meta+Z' : 'Control+Z'}
        icon="undo"
        disabled={!canUndo && !poseUndo}
        onClick={() => run('undo')}
      />
      <ToolButton
        label="Redo"
        shortcut={mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'}
        keys={mac ? 'Meta+Shift+Z' : 'Control+Shift+Z'}
        icon="redo"
        disabled={!canRedo && !poseRedo}
        onClick={() => run('redo')}
      />
    </div>
  )
}

export function ExportTools({ run }: { run(action: MenuAction): void }) {
  const { playhead } = useEditorState()
  const loading = useUi((s) => s.loading)
  const disabled = !bridge || !playhead.clipId || Boolean(loading)
  return (
    <div role="group" aria-label="Export">
      <Menu.Root>
        <ToolTip
          label="Export Animation"
          hint={!playhead.clipId ? 'Open a clip to export' : undefined}
        >
          <Menu.Trigger
            className="shell-icon shell-rail-icon"
            aria-label="Export Animation"
            disabled={disabled}
          >
            <ActionIcon name="exportAnimation" />
          </Menu.Trigger>
        </ToolTip>
        <Menu.Portal>
          <Menu.Positioner side="bottom" sideOffset={4} align="end" className="z-40">
            <Menu.Popup className="min-w-36 rounded-md border border-line bg-raised p-1 text-xs outline-none">
              <Menu.Item className={exportItem} onClick={() => run('exportGlb')}>
                GLB…
              </Menu.Item>
              <Menu.Item className={exportItem} onClick={() => run('exportFbx')}>
                FBX…
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  )
}

const exportItem =
  'cursor-default rounded-sm px-2 py-1.5 text-ink outline-none data-highlighted:bg-control'
