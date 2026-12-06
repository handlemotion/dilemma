import { Tooltip } from '@base-ui/react/tooltip'
import type { ReactElement, ReactNode } from 'react'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'

const TIP_DELAY = 120

/** Shares one delay across a toolbar, so after the first tooltip opens its neighbours open at once. */
export function ToolTipGroup({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delay={TIP_DELAY} closeDelay={0}>
      {children}
    </Tooltip.Provider>
  )
}

export function ToolTip({
  label,
  hint,
  shortcut,
  children,
}: {
  label: string
  hint?: string | undefined
  shortcut?: string | undefined
  children: ReactElement
}) {
  return (
    <Tooltip.Root>
      {/* The span takes the hover, since a disabled button gets no pointer events. */}
      <Tooltip.Trigger
        delay={TIP_DELAY}
        closeDelay={0}
        render={<span className="tool-tip-anchor" />}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} collisionPadding={6} className="z-50">
          <Tooltip.Popup className="tool-tip">
            <span className="tool-tip-label">
              {label}
              {shortcut && <kbd className="tool-tip-key">{shortcut}</kbd>}
            </span>
            {hint && <span className="tool-tip-hint">{hint}</span>}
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
  icon,
  pressed,
  disabled = false,
  onClick,
}: {
  label: string
  tip?: string
  hint?: string | undefined
  shortcut?: string
  /** The aria-keyshortcuts value, when `shortcut` is not already a single key. */
  keys?: string
  icon: ActionIconName
  pressed?: boolean
  disabled?: boolean
  onClick?(): void
}) {
  return (
    <ToolTip label={tip} hint={hint} shortcut={shortcut}>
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
        onClick={onClick}
      >
        <ActionIcon name={icon} />
      </button>
    </ToolTip>
  )
}
