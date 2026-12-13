import type { ViewAngle } from '@dilemma/view'
import { useEffect, useRef } from 'react'
import { bridge } from '../bridge.ts'
import { useUi } from '../ui-store.ts'
import {
  cubeTransform,
  lookFromView,
  onViewRotation,
  PROJECTION_SHORTCUT,
  toggleProjection,
  VIEW_LABELS,
  viewShortcut,
} from '../views.ts'

const SIZE = 40
const HALF = SIZE / 2

/**
 * Each side of the cube: the view it picks, where it sits on the cube in CSS's axes (Y down,
 * Z toward the viewer, so world +Y is CSS -Y), and its axis color, stronger on the + side.
 */
const FACES: readonly { angle: ViewAngle; place: string; color: string }[] = [
  { angle: 'front', place: '', color: 'rgb(62 99 221 / 0.75)' },
  { angle: 'back', place: 'rotateY(180deg)', color: 'rgb(62 99 221 / 0.35)' },
  { angle: 'right', place: 'rotateY(90deg)', color: 'rgb(229 72 77 / 0.75)' },
  { angle: 'left', place: 'rotateY(-90deg)', color: 'rgb(229 72 77 / 0.35)' },
  { angle: 'top', place: 'rotateX(90deg)', color: 'rgb(70 167 88 / 0.75)' },
  { angle: 'bottom', place: 'rotateX(-90deg)', color: 'rgb(70 167 88 / 0.35)' },
]

/**
 * A cube in the viewport's corner that turns with the view. Click a side to look from it.
 * Below it, a switch between perspective and orthographic.
 */
export function ViewCube() {
  const { viewAngle, viewCamera, projection } = useUi((s) => s.viewportSettings)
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
  const orthographic = projection === 'orthographic'
  return (
    <div
      role="group"
      aria-label="View cube"
      className="absolute top-2 right-2 flex flex-col items-center gap-1"
    >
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
                  data-tinted={viewAngle === angle || undefined}
                  className="selection-tint absolute inset-0 rounded-[3px] border border-white/40 brightness-100 transition-[filter] duration-100 hover:brightness-150"
                  style={{
                    background: color,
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
      <button
        type="button"
        aria-label="Orthographic"
        aria-pressed={orthographic}
        title={`${orthographic ? 'Orthographic' : 'Perspective'}: switch (${PROJECTION_SHORTCUT})`}
        className="shell-icon shell-toggle size-6 rounded-sm"
        onClick={toggleProjection}
      >
        <svg aria-hidden="true" width={16} height={16} viewBox="0 0 24 24" fill="none">
          {orthographic ? (
            <rect
              x="5.75"
              y="5.75"
              width="12.5"
              height="12.5"
              rx="1"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          ) : (
            <path
              d="M8.25 5.75H15.75L19.25 18.25H4.75L8.25 5.75Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </button>
    </div>
  )
}
