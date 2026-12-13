import { Menu } from '@base-ui/react/menu'
import { Fragment, type ReactNode } from 'react'
import { toggleOnionSkin } from '../onion-skin.ts'
import { COMPOSITION_GRIDS, SHADING_MODES, useUi, type ViewportSettings } from '../ui-store.ts'
import { ToolTip } from './tool-button.tsx'
import { PROJECTION_SHORTCUT, toggleProjection } from '../views.ts'

// Artwork © David & Storm GbR – Iconists. Licensed under https://iconists.co/license.
// Glyphs from @central-icons-react/round-outlined-radius-3-stroke-1.5@1.2.39.
const glyphs = {
  // Drawn for Dilemma in the same outline style. Orthographic: a cube face on, sides parallel.
  orthographic: (
    <path
      d="M3.75 9.75H14.25V20.25H3.75V9.75ZM9.75 3.75H20.25V14.25M3.75 9.75L9.75 3.75M14.25 9.75L20.25 3.75M14.25 20.25L20.25 14.25"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // Perspective: a cube whose far side shrinks toward the horizon.
  perspective: (
    <path
      d="M3.75 9.75H14.25V20.25H3.75V9.75ZM12.75 3.75H20.25V11.25H12.75V3.75ZM3.75 9.75L12.75 3.75M14.25 9.75L20.25 3.75M14.25 20.25L20.25 11.25"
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
  // Drawn to match the Central line set: 24px grid, 1.5 stroke, rounded ends.
  onionSkin: (
    <>
      <circle cx="16.5" cy="12" r="5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M14.25 7.54A5 5 0 1 0 14.25 16.46"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M9.75 7.54A5 5 0 1 0 9.75 16.46"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.5"
      />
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
}

const cameraActionClass = 'shell-icon shell-toggle size-6 rounded-sm @max-[340px]:size-5'
/** A rail button for a mode that stays on: its icon shows the state, with no highlight. */
const cameraIconClass = 'shell-icon size-6 rounded-sm @max-[340px]:size-5'

const menuItemClass = 'shell-menu-item selection-tint gap-1.5'

export function ViewportActions() {
  const settings = useUi((s) => s.viewportSettings)
  const setSettings = useUi((s) => s.setViewportSettings)
  const onionSkin = useUi((s) => s.onionSkin.shown)
  return (
    <div
      role="group"
      aria-label="Camera controls"
      data-animation-tools
      className="viewport-actions flex shrink-0 items-center gap-0.5 @max-[340px]:gap-0"
    >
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
      <button
        type="button"
        className={cameraIconClass}
        aria-label="Orthographic"
        aria-pressed={settings.projection === 'orthographic'}
        aria-keyshortcuts="Numpad5"
        title={
          settings.projection === 'orthographic'
            ? `Orthographic. Switch to perspective (${PROJECTION_SHORTCUT})`
            : `Perspective. Switch to orthographic (${PROJECTION_SHORTCUT})`
        }
        onClick={toggleProjection}
      >
        <Glyph name={settings.projection} />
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
      <ToolTip label="Onion skin" shortcut="O">
        <button
          type="button"
          className={cameraActionClass}
          aria-label="Onion skin"
          aria-pressed={onionSkin}
          aria-keyshortcuts="O"
          onClick={toggleOnionSkin}
        >
          <Glyph name="onionSkin" />
        </button>
      </ToolTip>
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
      <Menu.Separator className="shell-menu-separator" />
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
          <Menu.Popup className="shell-menu grid min-w-32">{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Glyph({ name, size = 16 }: { name: keyof typeof glyphs; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none">
      {glyphs[name]}
    </svg>
  )
}
