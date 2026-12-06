import { Menu } from '@base-ui/react/menu'
import type { CameraDrag } from '@dilemma/view'
import { Fragment, useRef, type ReactNode } from 'react'
import { notify } from './viewport-notice.tsx'
import { COMPOSITION_GRIDS, SHADING_MODES, useUi, type ViewportSettings } from '../ui-store.ts'

// Artwork © David & Storm GbR – Iconists. Licensed under https://iconists.co/license.
// Glyphs from @central-icons-react/round-outlined-radius-3-stroke-1.5@1.2.39.
const glyphs = {
  pan: (
    <path
      d="M15.75 7.75V6.75C15.75 5.64543 16.6454 4.75 17.75 4.75C18.8546 4.75 19.75 5.64543 19.75 6.75V10.75M19.75 11.25V14.0792C19.75 18.0395 16.5395 21.25 12.5792 21.25C9.91687 21.25 7.47366 19.775 6.23368 17.419L3.25 11.75L4.00061 10.8117C4.69063 9.94921 5.94921 9.80937 6.81174 10.4994L7.75 11.25V10.25M7.75 10V5.75C7.75 4.64543 8.64543 3.75 9.75 3.75C10.8546 3.75 11.75 4.64543 11.75 5.75V10.25M11.75 7.75V4.75C11.75 3.64543 12.6454 2.75 13.75 2.75C14.8546 2.75 15.75 3.64543 15.75 4.75V11"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  orbit: (
    <>
      <path
        d="M10.5 13.5L13.25 16.25L10.5 19"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13 16.25H12C6.33908 16.25 1.75 13.8995 1.75 11C1.75 8.10051 6.33908 5.75 12 5.75C17.6609 5.75 22.25 8.10051 22.25 11C22.25 12.8075 20.4667 14.4016 17.7521 15.346"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </>
  ),
  frame: (
    <path
      d="M3.75 8V6.75C3.75 5.09315 5.09315 3.75 6.75 3.75H8M3.75 16V17.25C3.75 18.9069 5.09315 20.25 6.75 20.25H8M16 3.75H17.25C18.9069 3.75 20.25 5.09315 20.25 6.75V8M20.25 16V17.25C20.25 18.9069 18.9069 20.25 17.25 20.25H16M10.75 15.25H13.25C14.3546 15.25 15.25 14.3546 15.25 13.25V10.75C15.25 9.64543 14.3546 8.75 13.25 8.75H10.75C9.64543 8.75 8.75 9.64543 8.75 10.75V13.25C8.75 14.3546 9.64543 15.25 10.75 15.25Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  lock: (
    <>
      <path
        d="M7.75 9.75H16.25M7.75 9.75C6.09315 9.75 4.75 11.0931 4.75 12.75V18.25C4.75 19.9069 6.09315 21.25 7.75 21.25H16.25C17.9069 21.25 19.25 19.9069 19.25 18.25V12.75C19.25 11.0931 17.9069 9.75 16.25 9.75M7.75 9.75V7.25C7.75 4.90279 9.65279 3 12 3C14.3472 3 16.25 4.90279 16.25 7.25V9.75"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 14V17"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  unlock: (
    <>
      <path
        d="M7.75 9.75H16.25C17.9069 9.75 19.25 11.0931 19.25 12.75V18.25C19.25 19.9069 17.9069 21.25 16.25 21.25H7.75C6.09315 21.25 4.75 19.9069 4.75 18.25V12.75C4.75 11.0931 6.09315 9.75 7.75 9.75ZM7.75 9.75V7C7.75 4.65279 9.65279 2.75 12 2.75C14.0926 2.75 15.832 4.26237 16.1847 6.25371"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 14V17"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  focus: (
    <path
      d="M2.75 5.75H15.25C16.9069 5.75 18.25 7.09315 18.25 8.75V21.25M5.75 2.75V15.25C5.75 16.9069 7.09315 18.25 8.75 18.25H21.25"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  ),
  guides: (
    <>
      <path d="M8.5 3.75V20.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M15.5 3.75V20.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M3.75 8.5H20.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M3.75 15.5H20.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),
  shading: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 20.5C16.6944 20.5 20.5 16.6944 20.5 12C20.5 7.30558 16.6944 3.5 12 3.5V20.5ZM22 12C22 17.5228 17.5228 22 12 22C11.7275 22 11.4573 21.9891 11.19 21.9676C6.04558 21.5549 2 17.2502 2 12C2 6.74975 6.04558 2.44515 11.19 2.03237C11.4573 2.01092 11.7275 2 12 2C17.5228 2 22 6.47715 22 12Z"
      fill="currentColor"
    />
  ),
  check: (
    <path
      d="M7.75 13.0625L10.9375 16.25L16.25 7.75"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
}

const cameraActionClass = 'shell-icon shell-toggle size-6 rounded-sm @max-[340px]:size-5'

const CAMERA_LOCKED = 'Unlock the camera first'

function notifyLocked() {
  notify(CAMERA_LOCKED)
}

const menuItemClass =
  'selection-tint relative isolate flex cursor-default items-center gap-1.5 rounded-sm px-2 py-1 text-ink outline-none data-highlighted:bg-control data-disabled:opacity-50'

type CameraMove = (deltaX: number, deltaY: number) => void

interface ViewportActionsProps {
  onFrame(): void
  beginCameraDrag(action: CameraDrag): CameraMove | null
}

const cameraArrowKeys: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [-12, 0],
  ArrowRight: [12, 0],
  ArrowUp: [0, -12],
  ArrowDown: [0, 12],
}

function CameraDragButton({
  action,
  label,
  locked,
  beginCameraDrag,
}: {
  action: CameraDrag
  label: string
  locked: boolean
  beginCameraDrag: ViewportActionsProps['beginCameraDrag']
}) {
  const drag = useRef<{ pointer: number; x: number; y: number; move: CameraMove } | null>(null)
  return (
    <button
      type="button"
      className={`${cameraActionClass} touch-none ${locked ? '' : 'cursor-grab active:cursor-grabbing'}`}
      aria-label={label}
      aria-description="Drag this button, or use the arrow keys when focused."
      title={locked ? CAMERA_LOCKED : `Drag to ${label.toLowerCase()}`}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return
        if (locked) return notifyLocked()
        const move = beginCameraDrag(action)
        if (!move) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, move }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (!current || current.pointer !== event.pointerId) return
        current.move(event.clientX - current.x, event.clientY - current.y)
        current.x = event.clientX
        current.y = event.clientY
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer === event.pointerId) drag.current = null
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drag.current) {
          event.stopPropagation()
          event.currentTarget.releasePointerCapture(drag.current.pointer)
          drag.current = null
          return
        }
        const delta = cameraArrowKeys[event.key]
        if (!delta || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        event.stopPropagation()
        if (locked) return notifyLocked()
        beginCameraDrag(action)?.(...delta)
      }}
    >
      <Glyph name={action === 'pan' ? 'pan' : 'orbit'} />
    </button>
  )
}

export function ViewportActions({ onFrame, beginCameraDrag }: ViewportActionsProps) {
  const settings = useUi((s) => s.viewportSettings)
  const setSettings = useUi((s) => s.setViewportSettings)
  return (
    <div
      role="group"
      aria-label="Camera controls"
      data-animation-tools
      className="viewport-actions flex shrink-0 items-center gap-0.5 @max-[340px]:gap-0"
    >
      <CameraDragButton
        action="pan"
        label="Pan camera"
        locked={settings.cameraLocked}
        beginCameraDrag={beginCameraDrag}
      />
      <CameraDragButton
        action="turn"
        label="Orbit camera"
        locked={settings.cameraLocked}
        beginCameraDrag={beginCameraDrag}
      />
      <button
        type="button"
        className={cameraActionClass}
        aria-label="Frame selection"
        aria-keyshortcuts="F"
        title={settings.cameraLocked ? CAMERA_LOCKED : 'Frame selection (F)'}
        onClick={settings.cameraLocked ? notifyLocked : onFrame}
      >
        <Glyph name="frame" />
      </button>
      <button
        type="button"
        className={cameraActionClass}
        aria-label="Lock camera"
        aria-pressed={settings.cameraLocked}
        title={settings.cameraLocked ? 'Unlock camera' : 'Lock camera'}
        onClick={() => setSettings({ cameraLocked: !settings.cameraLocked })}
      >
        <Glyph name={settings.cameraLocked ? 'lock' : 'unlock'} />
      </button>
      <button
        type="button"
        className={cameraActionClass}
        aria-label="Camera focus"
        aria-pressed={settings.cameraFrame}
        title="Camera focus (16:9)"
        onClick={() => setSettings({ cameraFrame: !settings.cameraFrame })}
      >
        <Glyph name="focus" />
      </button>
      <ViewportMenu
        label="Viewport guides"
        icon="guides"
        active={settings.compositionGrid !== 'none'}
      >
        <GuideItems />
      </ViewportMenu>
      <ViewportMenu label="Shading mode" icon="shading" active={settings.shading !== 'materials'}>
        <ShadingItems />
      </ViewportMenu>
    </div>
  )
}

function ViewportToggle({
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
      className={menuItemClass}
      checked={value}
      data-tinted={value || undefined}
      onCheckedChange={onChange}
      closeOnClick
    >
      <Checkmark checked={value} />
      {label}
    </Menu.CheckboxItem>
  )
}

function GuideItems() {
  const { floorGrid, compositionGrid, skeletonInPose } = useUi((s) => s.viewportSettings)
  const setSettings = useUi((s) => s.setViewportSettings)
  return (
    <>
      <ViewportToggle
        label="Floor grid"
        value={floorGrid}
        onChange={(value) => setSettings({ floorGrid: value })}
      />
      <ViewportToggle
        label="Skeleton in Pose Mode"
        value={skeletonInPose}
        onChange={(value) => setSettings({ skeletonInPose: value })}
      />
      <Menu.Separator className="my-1 border-t border-line" />
      <Menu.RadioGroup
        aria-label="Composition grid"
        value={compositionGrid}
        onValueChange={(value: ViewportSettings['compositionGrid']) =>
          setSettings({ compositionGrid: value })
        }
      >
        {COMPOSITION_GRIDS.map(({ value, label }) => (
          <Menu.RadioItem
            key={value}
            value={value}
            className={menuItemClass}
            data-tinted={compositionGrid === value || undefined}
            closeOnClick={false}
          >
            <Checkmark checked={compositionGrid === value} />
            {value === 'none' ? 'No composition grid' : label}
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
    </>
  )
}

function ShadingItems() {
  const shading = useUi((s) => s.viewportSettings.shading)
  const setSettings = useUi((s) => s.setViewportSettings)
  return (
    <Menu.RadioGroup
      aria-label="Shading mode"
      value={shading}
      onValueChange={(value: ViewportSettings['shading']) => setSettings({ shading: value })}
    >
      {SHADING_MODES.map(({ value, label }) => (
        <Menu.RadioItem
          key={value}
          value={value}
          className={menuItemClass}
          data-tinted={shading === value || undefined}
          closeOnClick
        >
          <Checkmark checked={shading === value} />
          {label}
        </Menu.RadioItem>
      ))}
    </Menu.RadioGroup>
  )
}

export function ViewportGuides() {
  const cameraFrame = useUi((s) => s.viewportSettings.cameraFrame)
  const compositionGrid = useUi((s) => s.viewportSettings.compositionGrid)
  if (!cameraFrame && compositionGrid === 'none') return null

  const divisions =
    compositionGrid === 'thirds'
      ? [100 / 3, 200 / 3]
      : compositionGrid === 'golden'
        ? [38.2, 61.8]
        : []
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 grid place-items-center overflow-hidden [container-type:size]"
    >
      <div
        className={
          cameraFrame
            ? 'relative aspect-video outline outline-ink/50 shadow-[0_0_0_100vmax_rgb(0_0_0/0.12)]'
            : 'relative size-full'
        }
        style={
          cameraFrame
            ? { width: 'min(86cqw, 86cqh * 16 / 9, (100cqh - 56px) * 16 / 9)' }
            : undefined
        }
      >
        {divisions.map((division) => (
          <Fragment key={division}>
            <span className="absolute inset-y-0 w-px bg-ink/35" style={{ left: `${division}%` }} />
            <span className="absolute inset-x-0 h-px bg-ink/35" style={{ top: `${division}%` }} />
          </Fragment>
        ))}
        {cameraFrame && (
          <span className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 rounded-full bg-white px-1.5 text-[10px] leading-4 font-medium text-neutral-900 tabular-nums">
            16:9
          </span>
        )}
      </div>
    </div>
  )
}

function ViewportMenu({
  label,
  icon,
  active,
  children,
}: {
  label: string
  icon: 'guides' | 'shading'
  active?: boolean
  children: ReactNode
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={cameraActionClass}
        aria-label={label}
        title={label}
        data-icon-active={active || undefined}
      >
        <Glyph name={icon} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
          <Menu.Popup className="grid min-w-32 rounded-md border border-line bg-raised p-1 text-xs outline-none">
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Checkmark({ checked }: { checked: boolean }) {
  return (
    <span className="grid size-3 shrink-0 place-items-center text-accent">
      {checked && <Glyph name="check" size={12} />}
    </span>
  )
}

function Glyph({ name, size = 16 }: { name: keyof typeof glyphs; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none">
      {glyphs[name]}
    </svg>
  )
}
