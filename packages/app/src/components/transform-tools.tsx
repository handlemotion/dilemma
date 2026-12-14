import { Menu } from '@base-ui/react/menu'
import type { TransformMode } from '@dilemma/view'
import type { MenuAction } from '../../electron/ipc.ts'
import { addPrimitive } from '../actions.ts'
import {
  addChildJoint,
  addHumanoidSkeleton,
  insertJointAbove,
  mirrorSelectedJoints,
  orientSelectedJoints,
  removeSelectedJoints,
  skeletonEditBlocked,
  sameSkeletonSelection,
  skeletonSelection,
} from '../skeleton-tools.ts'
import { addEffectorContact, pinSelection, toggleEffectorPin } from '../animation.ts'
import { bridge } from '../bridge.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { busyReason, useUi } from '../ui-store.ts'
import { RigReviewTool } from './rig-review.tsx'
import { ToolButton, ToolTip } from './tool-button.tsx'

interface TransformTool {
  mode: TransformMode
  label: string
  shortcut: string
  icon: ActionIconName
}

export const transformTools = [
  { mode: 'translate', label: 'Move', shortcut: 'w', icon: 'move' },
  { mode: 'rotate', label: 'Rotate', shortcut: 'e', icon: 'rotate' },
  { mode: 'scale', label: 'Scale', shortcut: 'r', icon: 'scale' },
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
          pressed={mode === tool.mode}
          onClick={() => useUi.getState().setTransformMode(tool.mode)}
        />
      ))}
    </div>
  )
}

export function EffectorTools() {
  const pin = useEditorState(() => pinSelection())
  const blocked = useUi(busyReason) ?? (pin ? undefined : 'Select a hand or foot first')
  return (
    <div role="group" aria-label="Effectors">
      <ToolButton
        label="Pin Effector"
        tip={pin?.pinned ? 'Unpin Effector' : 'Pin Effector'}
        demo="pinEffector"
        icon="pinEffector"
        pressed={Boolean(pin?.pinned)}
        blocked={blocked}
        onClick={toggleEffectorPin}
      />
      <ToolButton
        label="Add Contact"
        icon="addContact"
        blocked={blocked}
        onClick={addEffectorContact}
      />
    </div>
  )
}

export function CreateTools() {
  const blocked = useUi((s) => (s.loading ? IMPORTING : undefined))
  return (
    <div role="group" aria-label="Create object" data-object-tools>
      <RigReviewTool />
      <ToolButton
        label="Add Cube"
        icon="cube"
        blocked={blocked}
        onClick={() => addPrimitive('cube')}
      />
      <ToolButton
        label="Add Sphere"
        icon="sphere"
        blocked={blocked}
        onClick={() => addPrimitive('sphere')}
      />
      <ToolButton
        label="Add Camera"
        tip="Add Camera from View"
        icon="camera"
        blocked={blocked}
        onClick={() => addPrimitive('camera')}
      />
      <ToolButton
        label="Add Humanoid Skeleton"
        tip="Add Humanoid Skeleton, rigged"
        icon="skeleton"
        blocked={blocked}
        onClick={addHumanoidSkeleton}
      />
    </div>
  )
}

/** Joint tools for a skeleton made in Dilemma: add, insert, mirror, orient and remove joints. */
export function SkeletonTools() {
  const selection = useEditorState(skeletonSelection, sameSkeletonSelection)
  const busy = useUi(busyReason)
  const editBlocked = useEditorState(skeletonEditBlocked)
  const blocked = busy ?? editBlocked
  const several = (selection?.joints.length ?? 0) > 1
  const root = selection
    ? selection.character.skeleton.joints[selection.joints[0]!]!.parent < 0
    : false
  return (
    <div role="group" aria-label="Joint tools" data-object-tools>
      <ToolButton
        label="Add Joint"
        tip="Add a joint below the selected one"
        icon="addJoint"
        blocked={blocked}
        onClick={addChildJoint}
      />
      <ToolButton
        label="Insert Joint"
        tip="Insert a joint halfway up the bone into the selected one"
        icon="insertJoint"
        blocked={blocked ?? (root ? 'A root joint has no bone to split' : undefined)}
        onClick={insertJointAbove}
      />
      <ToolButton
        label="Mirror Joints"
        tip="Mirror the selected joints and those below to the other side"
        icon="mirrorJoint"
        blocked={blocked}
        onClick={mirrorSelectedJoints}
      />
      <ToolButton
        label="Orient Joints"
        tip="Orient the selected joints and those below: Y down the bone, Z forward"
        icon="orientJoint"
        blocked={blocked}
        onClick={orientSelectedJoints}
      />
      <ToolButton
        label={several ? 'Remove Joints' : 'Remove Joint'}
        tip={several ? 'Remove the selected joints' : 'Remove the selected joint'}
        icon="removeChain"
        blocked={blocked}
        onClick={removeSelectedJoints}
      />
    </div>
  )
}

export function HistoryTools({ run }: { run(action: MenuAction): void }) {
  const canUndo = useEditorState((s) => s.canUndo)
  const canRedo = useEditorState((s) => s.canRedo)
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
        blocked={canUndo || poseUndo ? undefined : 'Nothing to undo'}
        onClick={() => run('undo')}
      />
      <ToolButton
        label="Redo"
        shortcut={mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'}
        keys={mac ? 'Meta+Shift+Z' : 'Control+Shift+Z'}
        icon="redo"
        blocked={canRedo || poseRedo ? undefined : 'Nothing to redo'}
        onClick={() => run('redo')}
      />
    </div>
  )
}

export function ExportTools({ run }: { run(action: MenuAction): void }) {
  const clipId = useEditorState((s) => s.playhead.clipId)
  const loading = useUi((s) => s.loading)
  const blocked = !bridge
    ? 'Export runs in the desktop app'
    : loading
      ? IMPORTING
      : !clipId
        ? 'Open a clip to export'
        : undefined
  if (blocked)
    return (
      <div role="group" aria-label="Export">
        <ToolButton label="Export Animation" icon="exportAnimation" blocked={blocked} />
      </div>
    )
  return (
    <div role="group" aria-label="Export">
      <Menu.Root>
        <ToolTip label="Export Animation">
          <Menu.Trigger className="shell-icon shell-rail-icon" aria-label="Export Animation">
            <ActionIcon name="exportAnimation" />
          </Menu.Trigger>
        </ToolTip>
        <Menu.Portal>
          <Menu.Positioner side="bottom" sideOffset={4} align="end" className="z-40">
            <Menu.Popup className="shell-menu min-w-36">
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

const IMPORTING = 'Wait for the import to finish'

const exportItem = 'shell-menu-item'
