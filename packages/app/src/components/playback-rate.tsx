import { useViewTiming } from '../sequence.ts'
import { useUi } from '../ui-store.ts'

/**
 * The frames playback shows per second, while it plays. It turns the notice color when real-time
 * playback skips frames to keep up.
 */
export function PlaybackRate() {
  const { fps } = useViewTiming()
  const rate = useUi((s) => s.playbackRate)
  const speed = useUi((s) => s.playbackSpeed)
  const everyFrame = useUi((s) => s.playEveryFrame)
  if (!rate) return null
  const shown = rate.fps.toFixed(1)
  const target = Number((fps * speed).toFixed(3))
  const label = `Playing ${shown} of ${target} fps${
    rate.dropping ? ', skipping frames to keep real time' : everyFrame ? ', every frame' : ''
  }`
  return (
    <output
      aria-live="off"
      aria-label={label}
      title={label}
      className={`mr-auto shrink-0 font-mono text-xs tabular-nums ${rate.dropping ? 'text-notice' : 'text-faint'}`}
    >
      {shown} fps
    </output>
  )
}
