import {
  renameShot,
  setSceneTiming,
  shotLength,
  trimShot,
  type Command,
  type SceneTiming,
} from '@dilemma/core'
import type { ReactNode } from 'react'
import { commitWorkArea, editor, useEditorState } from '../editor.ts'
import { useActiveShot, useViewTiming } from '../sequence.ts'
import {
  COMPOSITION_GRIDS,
  SHADING_MODES,
  PLAYBACK_SPEEDS,
  resolveWorkArea,
  useUi,
} from '../ui-store.ts'
import { InspectorSection } from './inspector-section.tsx'
import { InspectorSelect } from './inspector-select.tsx'
import { Icon } from '../icons/central.tsx'
import { NumberField } from './number-field.tsx'

function commitTiming(field: keyof SceneTiming, value: number) {
  const ui = useUi.getState()
  try {
    editor.run(setSceneTiming({ [field]: value }))
    ui.setPlaying(false)
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

export function SceneInspector({ timing }: { timing: SceneTiming }) {
  const viewport = useUi((state) => state.viewportSettings)
  const setViewport = useUi((state) => state.setViewportSettings)

  return (
    <InspectorSection id="scene" title="Scene Settings" defaultExpanded>
      <ShotFields />
      <CompositionFields timing={timing} />
      <SettingsGroup title="Viewport">
        <Setting label="Shading">
          <InspectorSelect
            label="Shading"
            value={viewport.shading}
            items={SHADING_MODES}
            onChange={(shading) => setViewport({ shading })}
          />
        </Setting>
        <SettingSwitch
          label="Floor grid"
          checked={viewport.floorGrid}
          onChange={(floorGrid) => setViewport({ floorGrid })}
        />
        <SettingSwitch
          label="Camera frame"
          checked={viewport.cameraFrame}
          onChange={(cameraFrame) => setViewport({ cameraFrame })}
        />
        <Setting label="Composition grid">
          <InspectorSelect
            label="Composition grid"
            value={viewport.compositionGrid}
            items={COMPOSITION_GRIDS}
            onChange={(compositionGrid) => setViewport({ compositionGrid })}
          />
        </Setting>
        <SettingSwitch
          label="Lock camera"
          checked={viewport.cameraLocked}
          onChange={(cameraLocked) => setViewport({ cameraLocked })}
        />
      </SettingsGroup>
    </InspectorSection>
  )
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-line px-2 py-1">
      <h3 className="mb-1.5 text-xs leading-5 font-medium text-muted">{title}</h3>
      <div className="grid gap-1">{children}</div>
    </section>
  )
}

const settingRow = 'grid min-h-6 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2'

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={settingRow}>
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  )
}

function SettingSwitch({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange(checked: boolean): void
}) {
  return (
    <label className={`${settingRow} cursor-pointer`}>
      <span>{label}</span>
      <input
        className="peer sr-only"
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span
        aria-hidden="true"
        className="col-start-2 row-start-1 flex h-4 w-7 items-center justify-self-end rounded-full bg-control-divider p-0.5 text-faint peer-checked:justify-end peer-checked:bg-primary peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      >
        <span className="size-3 rounded-full bg-current shadow-xs" />
      </span>
    </label>
  )
}

function run(command: Command) {
  try {
    editor.run(command)
  } catch (error) {
    useUi.getState().setError(error instanceof Error ? error.message : String(error))
  }
}

/** The selected shot in the edit, or the open shot inside one. */
function ShotFields() {
  const shots = useEditorState((s) => s.doc.shots)
  const atScene = useUi((s) => s.atScene)
  const selectedId = useUi((s) => s.selectedShotId)
  const open = useActiveShot()
  const shot = atScene ? shots.find(({ id }) => id === selectedId) : open
  if (!shot) return null
  return (
    <SettingsGroup title="Shot">
      <Setting label="Name">
        <input
          key={shot.id + shot.name}
          aria-label="Shot name"
          className="h-6 min-w-0 rounded-md bg-raised px-2 text-right text-ink outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          defaultValue={shot.name}
          spellCheck={false}
          onBlur={(event) => {
            const name = event.currentTarget.value.trim()
            if (name && name !== shot.name) run(renameShot(shot.id, name))
            else event.currentTarget.value = shot.name
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.value = shot.name
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }}
        />
      </Setting>
      <Setting label="Start frame">
        <NumberField
          appearance="inspector"
          label="Shot start frame"
          value={shot.start}
          max={shot.end}
          onCommit={(value) => run(trimShot(shot.id, 'start', value))}
        />
      </Setting>
      <Setting label="End frame">
        <NumberField
          appearance="inspector"
          label="Shot end frame"
          value={shot.end}
          min={shot.start}
          onCommit={(value) => run(trimShot(shot.id, 'end', value))}
        />
      </Setting>
      <Setting label="Duration">
        <span className="text-right tabular-nums">{shotLength(shot)} frames</span>
      </Setting>
    </SettingsGroup>
  )
}

function CompositionFields({ timing }: { timing: SceneTiming }) {
  const savedArea = useEditorState((s) => s.doc.workArea)
  const workArea = useUi((s) => s.workArea)
  const autoKey = useUi((s) => s.autoKey)
  const speed = useUi((s) => s.playbackSpeed)
  const ui = useUi.getState()
  const view = useViewTiming()
  const { start, end } = resolveWorkArea(view, workArea ?? savedArea)
  return (
    <>
      <SettingsGroup title="Scene timeline">
        <Setting label="Frame rate">
          <NumberField
            appearance="inspector"
            label="Scene frame rate"
            value={timing.fps}
            step="any"
            min={0}
            unit="fps"
            onCommit={(value) => commitTiming('fps', value)}
          />
        </Setting>
        <Setting label="Start frame">
          <NumberField
            appearance="inspector"
            label="Scene start frame"
            value={timing.start}
            max={timing.end}
            onCommit={(value) => commitTiming('start', value)}
          />
        </Setting>
        <Setting label="End frame">
          <NumberField
            appearance="inspector"
            label="Scene end frame"
            value={timing.end}
            min={timing.start}
            onCommit={(value) => commitTiming('end', value)}
          />
        </Setting>
        <Setting label="Duration">
          <span className="text-right tabular-nums">{timing.end - timing.start + 1} frames</span>
        </Setting>
      </SettingsGroup>
      <SettingsGroup title="Preview">
        <Setting label="Start frame">
          <NumberField
            appearance="inspector"
            label="Preview start frame"
            value={start}
            min={view.start}
            max={end}
            onCommit={(value) => commitWorkArea({ start: value, end })}
          />
        </Setting>
        <Setting label="End frame">
          <NumberField
            appearance="inspector"
            label="Preview end frame"
            value={end}
            min={start}
            max={view.end}
            onCommit={(value) => commitWorkArea({ start, end: value })}
          />
        </Setting>
        <Setting label="Reset range">
          <button
            className="shell-icon justify-self-end"
            aria-label="Reset preview range"
            title="Reset preview range"
            disabled={start === view.start && end === view.end}
            onClick={() => commitWorkArea(null)}
          >
            <Icon name="rotate" size={15} />
          </button>
        </Setting>
        <Setting label="Playback speed">
          <select
            aria-label="Playback speed"
            className="h-6 rounded-md bg-raised px-2"
            value={speed}
            onChange={(event) => {
              const next = PLAYBACK_SPEEDS.find((value) => value === Number(event.target.value))
              if (next) ui.setPlaybackSpeed(next)
            }}
          >
            {PLAYBACK_SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </Setting>
      </SettingsGroup>
      <SettingsGroup title="Keying">
        <SettingSwitch label="Key All Changes" checked={autoKey} onChange={ui.setAutoKey} />
      </SettingsGroup>
    </>
  )
}
