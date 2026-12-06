import { addPrimitive } from '../actions.ts'
import { Menu } from '@base-ui/react/menu'
import type { ReactNode } from 'react'
import { pinSelection, toggleEffectorPin } from '../animation.ts'
import { bridge } from '../bridge.ts'
import { RigReviewTool } from './rig-review.tsx'
import type { TransformMode } from '@dilemma/view'
import type { MenuAction } from '../../electron/ipc.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { Icon } from '../icons/central.tsx'
import { useUi } from '../ui-store.ts'

interface TransformTool {
  mode: TransformMode
  label: string
  shortcut: string
  icon: ActionIconName
}

const viewportTransforms = [
  { mode: 'translate', label: 'Move', shortcut: 'w', icon: 'move' },
  { mode: 'rotate', label: 'Rotate', shortcut: 'e', icon: 'rotate' },
  { mode: 'scale', label: 'Scale', shortcut: 'r', icon: 'scale' },
] as const satisfies readonly TransformTool[]

export const transformTools = viewportTransforms

export function ProjectTools({ run }: { run(action: MenuAction): void }) {
  const { canUndo, canRedo, doc, playhead } = useEditorState()
  const loading = useUi((s) => s.loading)

  return (
    <>
      <div role="group" aria-label="History" data-action-group="history">
        <ToolbarAction
          icon={<Icon name="undo" size={20} />}
          label="Undo"
          disabled={!canUndo}
          run={() => run('undo')}
        />
        <ToolbarAction
          icon={<Icon name="redo" size={20} />}
          label="Redo"
          disabled={!canRedo}
          run={() => run('redo')}
        />
      </div>
      <div role="group" aria-label="Character and clip" data-action-group="setup">
        <ToolbarAction
          icon={<ActionIcon name="importCharacter" />}
          label="Import Character"
          disabled={Boolean(loading)}
          run={() => run('open')}
        />
        <ToolbarAction
          icon={<ActionIcon name="newClip" />}
          label="New Clip"
          disabled={!doc.characters.length}
          run={() => run('newClip')}
        />
        <RigReviewTool />
      </div>
      <div role="group" aria-label="Create object" data-action-group="setup">
        {(['cube', 'sphere'] as const).map((shape) => (
          <ToolbarAction
            key={shape}
            label={shape === 'cube' ? 'Add Cube' : 'Add Sphere'}
            disabled={Boolean(loading)}
            run={() => addPrimitive(shape)}
            icon={
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {shape === 'cube' ? (
                  <path d="M12 2.8 21 8v9l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v9" />
                ) : (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <ellipse cx="12" cy="12" rx="4" ry="9" />
                    <path d="M3 12q9 5 18 0" />
                  </>
                )}
              </svg>
            }
          />
        ))}
      </div>
      <div role="group" aria-label="Export">
        <Menu.Root>
          <Menu.Trigger
            className="shell-icon shell-rail-icon"
            data-action-group="export"
            aria-label="Export Animation"
            title="Export Animation"
            disabled={!bridge || !playhead.clipId || Boolean(loading)}
          >
            <ActionIcon name="exportAnimation" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="top" sideOffset={4} align="start" className="z-40">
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
    </>
  )
}

const exportItem =
  'cursor-default rounded-sm px-2 py-1.5 text-ink outline-none data-highlighted:bg-control'

export function ViewportTransformTools() {
  return (
    <>
      <div role="group" aria-label="Transform modes">
        {viewportTransforms.map((tool) => (
          <TransformToolButton key={tool.mode} tool={tool} />
        ))}
      </div>
      <div role="group" aria-label="Pinning">
        <PinEffectorTool />
      </div>
    </>
  )
}

function PinEffectorTool() {
  const pin = useEditorState(() => pinSelection())
  const drafting = useUi((s) => Boolean(s.transformDraft || s.rigSetup))
  return (
    <button
      type="button"
      className="shell-icon shell-rail-icon shell-toggle"
      data-action-group="pose"
      aria-label="Pin Effector"
      aria-pressed={Boolean(pin?.pinned)}
      disabled={!pin || drafting}
      title={pin?.pinned ? 'Unpin Effector' : pin ? 'Pin Effector' : 'Select a hand or foot to pin'}
      onClick={toggleEffectorPin}
    >
      <ActionIcon name="pinEffector" />
    </button>
  )
}

function ToolbarAction({
  icon,
  label,
  disabled,
  run,
}: {
  icon: ReactNode
  label: string
  disabled: boolean
  run(): void
}) {
  return (
    <button
      type="button"
      className="shell-icon shell-rail-icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={run}
    >
      {icon}
    </button>
  )
}

function TransformToolButton({ tool }: { tool: TransformTool }) {
  const { mode, shortcut, icon, label } = tool
  const active = useUi((s) => s.transformMode === mode)
  const key = shortcut.toUpperCase()
  return (
    <button
      type="button"
      className="shell-icon shell-rail-icon shell-toggle"
      data-action-group={mode === 'ik' ? 'pose' : 'transform'}
      aria-label={label}
      aria-pressed={active}
      aria-keyshortcuts={key}
      title={`${label} (${key})`}
      onClick={() => useUi.getState().setTransformMode(mode)}
    >
      <ActionIcon name={icon} />
    </button>
  )
}
