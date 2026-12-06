import { setSceneTiming, setClipTiming, type Clip, type SceneTiming } from '@dilemma/core'
import type { ReactNode } from 'react'
import { editor } from '../editor.ts'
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
    if (!editor.getState().playhead.clipId) ui.setPlaying(false)
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

export function SceneInspector({ timing, clip }: { timing: SceneTiming; clip: Clip | undefined }) {
  const { fps, start, end } = timing
  const viewport = useUi((state) => state.viewportSettings)
  const setViewport = useUi((state) => state.setViewportSettings)

  return (
    <InspectorSection id="scene" title="Scene Settings" defaultExpanded>
      <CompositionFields key={clip?.id ?? null} clip={clip} sceneTiming={timing} />
      {clip && (
        <SettingsGroup title="Animation Defaults">
          <Setting label="Frame rate">
            <NumberField
              appearance="inspector"
              label="Scene frame rate"
              value={fps}
              min={0}
              step="any"
              unit="fps"
              onCommit={(value) => commitTiming('fps', value)}
            />
          </Setting>
          <Setting label="Start frame">
            <NumberField
              appearance="inspector"
              label="Scene start frame"
              value={start}
              min={-0x80000000}
              max={end}
              onCommit={(value) => commitTiming('start', value)}
            />
          </Setting>
          <Setting label="End frame">
            <NumberField
              appearance="inspector"
              label="Scene end frame"
              value={end}
              min={start}
              max={0x7fffffff}
              onCommit={(value) => commitTiming('end', value)}
            />
          </Setting>
        </SettingsGroup>
      )}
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

function CompositionFields({
  clip,
  sceneTiming,
}: {
  clip: Clip | undefined
  sceneTiming: SceneTiming
}) {
  const timing = clip ?? sceneTiming
  const workArea = useUi((s) => s.workArea)
  const autoKey = useUi((s) => s.autoKey)
  const speed = useUi((s) => s.playbackSpeed)
  const ui = useUi.getState()
  const { clipId, start, end } = resolveWorkArea(clip, sceneTiming, workArea)
  function commit(field: 'fps' | 'start' | 'end', value: number) {
    try {
      const patch = { [field]: value }
      editor.run(clip ? setClipTiming(clip.id, patch) : setSceneTiming(patch))
      ui.setPlaying(false)
    } catch (error) {
      ui.setError(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <>
      <SettingsGroup title={clip ? `Clip · ${clip.name}` : 'Animation Defaults'}>
        <Setting label="Frame rate">
          <NumberField
            appearance="inspector"
            label={clip ? 'Clip frame rate' : 'Scene frame rate'}
            value={timing.fps}
            step="any"
            min={0}
            unit="fps"
            onCommit={(value) => commit('fps', value)}
          />
        </Setting>
        <Setting label="Start frame">
          <NumberField
            appearance="inspector"
            label={clip ? 'Clip start frame' : 'Scene start frame'}
            value={timing.start}
            max={timing.end}
            onCommit={(value) => commit('start', value)}
          />
        </Setting>
        <Setting label="End frame">
          <NumberField
            appearance="inspector"
            label={clip ? 'Clip end frame' : 'Scene end frame'}
            value={timing.end}
            min={timing.start}
            onCommit={(value) => commit('end', value)}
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
            min={timing.start}
            max={end}
            onCommit={(value) => ui.setWorkArea({ clipId, start: value, end })}
          />
        </Setting>
        <Setting label="End frame">
          <NumberField
            appearance="inspector"
            label="Preview end frame"
            value={end}
            min={start}
            max={timing.end}
            onCommit={(value) => ui.setWorkArea({ clipId, start, end: value })}
          />
        </Setting>
        <Setting label="Reset range">
          <button
            className="shell-icon justify-self-end"
            aria-label="Reset preview range"
            title="Reset preview range"
            disabled={start === timing.start && end === timing.end}
            onClick={() => ui.setWorkArea(null)}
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
        <SettingSwitch label="Auto Key" checked={autoKey} onChange={ui.setAutoKey} />
      </SettingsGroup>
    </>
  )
}
