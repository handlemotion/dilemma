import { Tooltip } from '@base-ui/react/tooltip'
import type { ReactElement, ReactNode } from 'react'
import { notify } from './viewport-notice.tsx'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { ToolDemo, toolDemoText, type ToolDemoName } from './tool-demos.tsx'

const TIP_DELAY = 120

/** Shares one delay across a toolbar, so after the first tooltip opens its neighbours open at once. */
export function ToolTipGroup({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delay={TIP_DELAY} closeDelay={0}>
      {children}
    </Tooltip.Provider>
  )
}

/**
 * A toolbar tooltip. Text-only by default; with a `demo` it becomes a card
 * with a short looping recording of the tool in use above its name.
 */
export function ToolTip({
  label,
  hint,
  shortcut,
  badge,
  demo,
  disabled = false,
  children,
}: {
  label: string
  /** Keeps the tooltip shut, such as while its control is dragged. */
  disabled?: boolean
  hint?: string | undefined
  shortcut?: string | undefined
  /** A short tag where the shortcut goes, such as Soon for a tool that is not ready. */
  badge?: string | undefined
  demo?: ToolDemoName | undefined
  children: ReactElement
}) {
  return (
    <Tooltip.Root disabled={disabled}>
      {/* The span takes the hover, since a disabled button gets no pointer events. */}
      <Tooltip.Trigger
        delay={TIP_DELAY}
        closeDelay={0}
        render={<span className="tool-tip-anchor" />}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={4} collisionPadding={6} className="z-50">
          <Tooltip.Popup className="tool-tip" data-rich={demo ? '' : undefined}>
            {demo && (
              <div className="tool-tip-media">
                <ToolDemo name={demo} />
              </div>
            )}
            <span className="tool-tip-label">
              {label}
              {shortcut && <kbd className="tool-tip-key">{shortcut}</kbd>}
              {badge && <span className="tool-tip-key">{badge}</span>}
            </span>
            {demo && <span className="tool-tip-text">{toolDemoText[demo]}</span>}
            {hint && (
              <span className={demo ? 'tool-tip-text tool-tip-hint' : 'tool-tip-hint'}>{hint}</span>
            )}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function ToolButton({
  label,
  tip = label,
  hint,
  shortcut,
  keys = shortcut?.length === 1 ? shortcut : undefined,
  badge,
  demo,
  icon,
  pressed,
  disabled = false,
  blocked,
  onClick,
}: {
  label: string
  tip?: string
  hint?: string | undefined
  shortcut?: string
  /** The aria-keyshortcuts value, when `shortcut` is not already a single key. */
  keys?: string
  /** A short recording shown in the tooltip, for tools that are easier shown than told. */
  badge?: string
  demo?: ToolDemoName
  icon: ActionIconName
  pressed?: boolean
  /** Only for tools that are not built yet. A real tool that cannot run now says why with `blocked`. */
  disabled?: boolean
  /** Why the tool cannot run right now. It stays clickable and a click shows this over the viewport. */
  blocked?: string | undefined
  onClick?(): void
}) {
  return (
    <ToolTip label={tip} hint={hint ?? blocked} shortcut={shortcut} badge={badge} demo={demo}>
      <button
        type="button"
        className={
          pressed === undefined
            ? 'shell-icon shell-rail-icon'
            : 'shell-icon shell-rail-icon shell-toggle'
        }
        aria-label={label}
        aria-pressed={pressed}
        aria-keyshortcuts={keys}
        disabled={disabled}
        onClick={blocked ? () => notify(blocked) : onClick}
      >
        <ActionIcon name={icon} />
      </button>
    </ToolTip>
  )
}
