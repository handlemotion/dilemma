import type { ViewAngle } from '@dilemma/view'
import { useEffect, useRef } from 'react'
import { bridge } from '../bridge.ts'
import { useUi } from '../ui-store.ts'
import { cubeTransform, lookFromView, onViewRotation, VIEW_LABELS, viewShortcut } from '../views.ts'

const SIZE = 28
const HALF = SIZE / 2

/**
 * Each side of the cube: the view it picks, where it sits on the cube in CSS's axes (Y down,
 * Z toward the viewer, so world +Y is CSS -Y), and its axis color, the bright shade on the
 * + side and a deep one on the - side, as saturated as the timeline's layer colors.
 */
const FACES: readonly { angle: ViewAngle; place: string; color: string }[] = [
  { angle: 'front', place: '', color: '#3d8bff' },
  { angle: 'back', place: 'rotateY(180deg)', color: '#1f56c9' },
  { angle: 'right', place: 'rotateY(90deg)', color: '#ff4f4a' },
  { angle: 'left', place: 'rotateY(-90deg)', color: '#c42b2b' },
  { angle: 'top', place: 'rotateX(90deg)', color: '#2fd06a' },
  { angle: 'bottom', place: 'rotateX(-90deg)', color: '#16954a' },
]

/**
 * A cube in the viewport's corner that turns with the view. Click a side to look from it.
 */
export function ViewCube() {
  const { viewCamera } = useUi((s) => s.viewportSettings)
  const rigSetup = useUi((s) => s.rigSetup)
  const cube = useRef<HTMLDivElement>(null)
  const hidden = Boolean(viewCamera || rigSetup)
  useEffect(() => {
    if (hidden) return
    return onViewRotation((rotation) => {
      if (cube.current) cube.current.style.transform = cubeTransform(rotation)
    })
  }, [hidden])
  if (hidden) return null
  const command =
    bridge?.platform === 'darwin' || (!bridge && navigator.platform.startsWith('Mac'))
      ? '⌘'
      : 'Ctrl+'
  return (
    <div role="group" aria-label="View cube" className="absolute top-1.5 right-1.5">
      {/* Room for the cube turned to a corner, which reaches √3 times its side. */}
      <div
        className="grid place-items-center"
        style={{ width: SIZE * 1.8, height: SIZE * 1.8, perspective: SIZE * 8 }}
      >
        <div style={{ width: SIZE, height: SIZE, transformStyle: 'preserve-3d' }}>
          <div ref={cube} className="relative size-full" style={{ transformStyle: 'preserve-3d' }}>
            {FACES.map(({ angle, place, color }) => {
              const shortcut = viewShortcut(angle, command)
              const name = `${VIEW_LABELS[angle]} view`
              return (
                <button
                  key={angle}
                  type="button"
                  aria-label={name}
                  title={shortcut ? `${name} (${shortcut})` : name}
                  className="absolute inset-0 transition-[filter] duration-100 hover:brightness-125"
                  style={{
                    background: color,
                    // Square sides meet edge to edge; a faint dark hairline marks each seam.
                    boxShadow: 'inset 0 0 0 0.5px rgb(0 0 0 / 0.25)',
                    // Keeps each side's edge inside its layer, so the turned sides draw smooth.
                    outline: '1px solid transparent',
                    backfaceVisibility: 'hidden',
                    transform: `${place} translateZ(${HALF}px)`,
                  }}
                  onClick={() => lookFromView(angle)}
                />
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
