import { Dialog } from '@base-ui/react/dialog'
import { setClipTiming, setSceneTiming } from '@dilemma/core'
import { editor, useEditorState } from '../editor.ts'
import { Icon } from '../icons/central.tsx'
import { PLAYBACK_SPEEDS, resolveWorkArea, useUi } from '../ui-store.ts'
import { NumberField } from './number-field.tsx'
import { Setting, SettingsGroup, SettingSwitch } from './scene-inspector.tsx'

export function CompositionSettings() {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        className="shell-icon shell-rail-icon"
        aria-label="Composition settings"
        title="Composition settings"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <path d="M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11" />
          <circle cx="10" cy="6" r="2" />
          <circle cx="16" cy="12" r="2" />
          <circle cx="8" cy="18" r="2" />
        </svg>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/15" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-80 max-w-[95vw] -translate-1/2 overflow-auto rounded-xl border border-line bg-panel pb-2 text-xs text-ink shadow-xl [&_section]:px-4 [&_section]:py-3">
          <div className="flex items-center justify-between px-4 py-2">
            <Dialog.Title className="text-sm font-semibold">Composition settings</Dialog.Title>
            <Dialog.Close aria-label="Close settings" title="Close settings" className="shell-icon">
              <span aria-hidden="true" className="text-lg">
                ×
              </span>
            </Dialog.Close>
          </div>
          <CompositionFields />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CompositionFields() {
  const { doc, playhead } = useEditorState()
  const clip = doc.clips.find((item) => item.id === playhead.clipId)
  const timing = clip ?? doc.sceneTiming
  const workArea = useUi((s) => s.workArea)
  const autoKey = useUi((s) => s.autoKey)
  const speed = useUi((s) => s.playbackSpeed)
  const ui = useUi.getState()
  const { clipId, start, end } = resolveWorkArea(clip, doc.sceneTiming, workArea)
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
      <SettingsGroup title={clip?.name ?? 'Scene timing'}>
        <Setting label="Frame rate">
          <NumberField
            appearance="inspector"
            label="Composition frame rate"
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
            label="Composition start frame"
            value={timing.start}
            max={timing.end}
            onCommit={(value) => commit('start', value)}
          />
        </Setting>
        <Setting label="End frame">
          <NumberField
            appearance="inspector"
            label="Composition end frame"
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
