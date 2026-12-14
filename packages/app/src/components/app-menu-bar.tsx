import { Menu } from '@base-ui/react/menu'
import { Menubar } from '@base-ui/react/menubar'
import { Fragment, type ReactNode } from 'react'
import { isCamera } from '@dilemma/core'
import type { MenuAction } from '../../electron/ipc.ts'
import { addPrimitive } from '../actions.ts'
import { bridge } from '../bridge.ts'
import { editor, useEditorState } from '../editor.ts'
import { Icon } from '../icons/central.tsx'
import { ONION_SKIN_COUNTS, useUi, type OnionSkinSettings } from '../ui-store.ts'
import { canEulerFilter } from './curve-channels.ts'

/** The radio value of the free view in the View menu. Cameras use their object ids. */
const PERSPECTIVE = 'perspective'

const itemClass = 'shell-menu-item selection-tint justify-between gap-6'
const separatorClass = 'shell-menu-separator'

export function AppMenuBar({ run }: { run(action: MenuAction): void }) {
  const doc = useEditorState((s) => s.doc)
  const selection = useEditorState((s) => s.selection)
  const clipId = useEditorState((s) => s.playhead.clipId)
  const canUndo = useEditorState((s) => s.canUndo)
  const canRedo = useEditorState((s) => s.canRedo)
  const poseUndo = useUi((s) => s.poseUndo.length > 0)
  const poseRedo = useUi((s) => s.poseRedo.length > 0)
  const loading = useUi((s) => s.loading)
  const playing = useUi((s) => s.playing)
  const loop = useUi((s) => s.loopPlayback)
  const everyFrame = useUi((s) => s.playEveryFrame)
  const animatedOnly = useUi((s) => s.animatedPropertiesOnly)
  const viewCamera = useUi((s) => s.viewportSettings.viewCamera)
  const cameras = doc.characters.filter(isCamera)
  const view = cameras.some(({ id }) => id === viewCamera) ? viewCamera! : PERSPECTIVE
  const canDeleteKeys = useUi((state) =>
    state.timelineMode === 'curves' && state.curveTarget
      ? state.curveSelection.length > 0
      : state.selectedContact?.clipId === clipId ||
        Boolean(state.timelineRange && state.timelineRange.rowId !== 'preview'),
  )
  const active = doc.clips.find((clip) => clip.id === clipId)
  const curveTarget = useUi((state) => (state.timelineMode === 'curves' ? state.curveTarget : null))
  const canFilter =
    !!active && curveTarget?.clipId === active.id && canEulerFilter(active, curveTarget.channels)
  const layerRow = useUi((state) => state.activeTimelineRow)
  const hasLayer =
    active?.layers?.some(
      (l) => layerRow?.clipId === active.id && layerRow.rowId === `layer:${l.id}`,
    ) ?? false
  const owner = selection.joints[0]?.characterId ?? active?.characterId ?? doc.characters[0]?.id
  const takes = doc.clips.filter((clip) => clip.characterId === owner)
  const hasCharacter = doc.characters.length > 0
  const fileDisabled = !bridge || Boolean(loading)
  const mac = bridge?.platform === 'darwin' || (!bridge && navigator.platform.startsWith('Mac'))
  const command = mac ? '⌘' : 'Ctrl+'
  const shifted = mac ? `⇧${command}` : 'Ctrl+Shift+'

  return (
    <Menubar
      data-animation-tools
      aria-label="Application menu"
      modal={false}
      className="flex h-full items-center gap-1 @max-[340px]:gap-0"
    >
      <AppMenu title="File">
        <Command
          label="Import Character…"
          shortcut={bridge && `${command}O`}
          disabled={Boolean(loading)}
          onClick={() => run('open')}
        />
        <Command
          label="Open Project…"
          shortcut={bridge && `${shifted}O`}
          disabled={fileDisabled}
          onClick={() => run('openProject')}
        />
        <Menu.Separator className={separatorClass} />
        <Command
          label="Save Project"
          shortcut={bridge && `${command}S`}
          disabled={fileDisabled}
          onClick={() => run('saveProject')}
        />
        <Command
          label="Save Project As…"
          shortcut={bridge && `${shifted}S`}
          disabled={fileDisabled}
          onClick={() => run('saveProjectAs')}
        />
        <Menu.Separator className={separatorClass} />
        <Command
          label="Export GLB…"
          disabled={fileDisabled || !clipId}
          onClick={() => run('exportGlb')}
        />
        <Command
          label="Export FBX…"
          disabled={fileDisabled || !clipId}
          onClick={() => run('exportFbx')}
        />
      </AppMenu>
      <AppMenu title="Edit">
        <Command
          label="Undo"
          shortcut={`${command}Z`}
          disabled={!canUndo && !poseUndo}
          onClick={() => run('undo')}
        />
        <Command
          label="Redo"
          shortcut={`${shifted}Z`}
          disabled={!canRedo && !poseRedo}
          onClick={() => run('redo')}
        />
      </AppMenu>
      <AppMenu title="View">
        <Menu.RadioGroup
          aria-label="Look through"
          value={view}
          onValueChange={(id: string) =>
            useUi.getState().setViewportSettings({ viewCamera: id === PERSPECTIVE ? null : id })
          }
        >
          {[{ id: PERSPECTIVE, name: 'Perspective' }, ...cameras].map(({ id, name }) => (
            <Menu.RadioItem
              key={id}
              value={id}
              className={itemClass}
              data-tinted={view === id || undefined}
              closeOnClick
            >
              <span className="max-w-48 truncate">{name}</span>
              <Menu.RadioItemIndicator aria-hidden="true" className="text-accent">
                ✓
              </Menu.RadioItemIndicator>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
        <Menu.Separator className={separatorClass} />
        <Command
          label="New Camera from View"
          disabled={Boolean(loading)}
          onClick={() => addPrimitive('camera')}
        />
        <Command label="Frame Selection" shortcut="F" onClick={() => run('frame')} />
        <Menu.Separator className={separatorClass} />
        <OnionSkinOptions />
      </AppMenu>
      <AppMenu title="Timeline">
        <Command
          label={playing ? 'Pause' : 'Play'}
          shortcut="Space"
          onClick={() => run('togglePlayback')}
        />
        <Toggle label="Loop Playback" value={loop} onChange={() => run('toggleLoopPlayback')} />
        <Toggle
          label="Play Every Frame"
          value={everyFrame}
          onChange={() => run('togglePlayEveryFrame')}
        />
        <Menu.Separator className={separatorClass} />
        {takes.length > 1 && (
          <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger className={itemClass} disabled={!hasCharacter}>
              Source clips
              <Icon name="chevronRight" size={12} className="-me-1 shrink-0 text-faint" />
            </Menu.SubmenuTrigger>
            <Menu.Portal>
              <Menu.Positioner side="right" align="start" sideOffset={3} className="z-50">
                <Menu.Popup className="shell-menu min-w-36">
                  <Menu.RadioGroup
                    value={active?.id ?? ''}
                    onValueChange={(id) => {
                      const ui = useUi.getState()
                      ui.setPlaying(false)
                      ui.setTimelineRange(null)
                      ui.setActiveTimelineRow(null)
                      editor.setPlayhead({ clipId: id })
                    }}
                  >
                    {takes.map((take) => (
                      <Menu.RadioItem
                        key={take.id}
                        value={take.id}
                        className={itemClass}
                        data-tinted={take.id === active?.id || undefined}
                      >
                        {take.name}
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.SubmenuRoot>
        )}
        <Command
          label="Duplicate Selected Layer"
          shortcut={command + 'D'}
          disabled={!hasLayer}
          onClick={() => run('duplicateLayer')}
        />
        <Command
          label="Delete Selected Layer"
          disabled={!hasLayer}
          onClick={() => run('deleteLayer')}
        />
        <Command
          label="Add Animation Layer"
          disabled={!hasCharacter}
          onClick={() => run('newLayer')}
        />
        <Command
          label="Set Key"
          shortcut="S"
          disabled={selection.joints.length === 0}
          onClick={() => run('keySelection')}
        />
        <Command
          label="Delete Selected Keys"
          shortcut="Delete"
          disabled={!canDeleteKeys}
          onClick={() => run('deleteKeys')}
        />
        <Command label="Euler Filter" disabled={!canFilter} onClick={() => run('eulerFilter')} />
        <Menu.Separator className={separatorClass} />
        <Command
          label={animatedOnly ? 'Show All Properties' : 'Show Animated Properties Only'}
          shortcut="U"
          disabled={!hasCharacter}
          onClick={() => run('toggleAnimatedProperties')}
        />
      </AppMenu>
    </Menubar>
  )
}

const ONION_SKIN_SPACING = [
  { value: 'frames', label: 'Every Frame' },
  { value: 'keys', label: 'Neighboring Keys' },
] as const

/** Picking how the onion skin ghosts the pose shows the ghosts. */
const changeOnionSkin = (settings: Partial<OnionSkinSettings>) =>
  useUi.getState().setOnionSkin({ ...settings, shown: true })

function OnionSkinOptions() {
  const { count, at } = useUi((s) => s.onionSkin)
  const choices = [
    {
      label: 'Onion skin spacing',
      value: at,
      items: ONION_SKIN_SPACING,
      pick: (value: string) => changeOnionSkin({ at: value as OnionSkinSettings['at'] }),
    },
    {
      label: 'Onion skin ghosts',
      value: String(count),
      items: ONION_SKIN_COUNTS.map((n) => ({ value: String(n), label: `${n} Before and After` })),
      pick: (value: string) => changeOnionSkin({ count: Number(value) }),
    },
  ]
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className={itemClass}>
        Onion Skin
        <Icon name="chevronRight" size={12} className="-me-1 shrink-0 text-faint" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner side="right" align="start" sideOffset={3} className="z-50">
          <Menu.Popup className="shell-menu min-w-36">
            {choices.map(({ label, value, items, pick }, index) => (
              <Fragment key={label}>
                {index > 0 && <Menu.Separator className={separatorClass} />}
                <Menu.RadioGroup aria-label={label} value={value} onValueChange={pick}>
                  {items.map((item) => (
                    <Menu.RadioItem
                      key={item.value}
                      value={item.value}
                      className={itemClass}
                      data-tinted={value === item.value || undefined}
                      closeOnClick
                    >
                      {item.label}
                      <Menu.RadioItemIndicator aria-hidden="true" className="text-accent">
                        ✓
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Fragment>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
}

function AppMenu({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="shell-press inline-flex h-6 items-center rounded-md px-1.5 text-ink hover:bg-control data-popup-open:bg-control">
        {title}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={5} className="z-50">
          <Menu.Popup className="shell-menu min-w-36">{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Command({
  label,
  shortcut,
  disabled,
  onClick,
}: {
  label: string
  shortcut?: string | undefined
  disabled?: boolean
  onClick(): void
}) {
  return (
    <Menu.Item className={itemClass} disabled={disabled} onClick={onClick}>
      {label}
      {shortcut && (
        <kbd aria-hidden="true" className="text-xs text-faint">
          {shortcut}
        </kbd>
      )}
    </Menu.Item>
  )
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string
  value: boolean
  onChange(value: boolean): void
}) {
  return (
    <Menu.CheckboxItem
      className={itemClass}
      checked={value}
      data-tinted={value || undefined}
      onCheckedChange={onChange}
      closeOnClick
    >
      {label}
    </Menu.CheckboxItem>
  )
}
