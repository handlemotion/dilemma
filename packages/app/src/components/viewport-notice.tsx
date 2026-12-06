import type { CSSProperties } from 'react'
import { toast, Toaster } from 'sonner'

const TOASTER = 'viewport'

/**
 * Shows why a tool could not run, as a yellow toast at the bottom of the viewport, where the
 * user is looking rather than in a tooltip they may never open. The same reason twice updates
 * the toast it already shows instead of stacking a copy.
 */
export function notify(text: string): void {
  toast.custom(() => <Notice text={text} />, { id: text, toasterId: TOASTER, duration: 2600 })
}

function Notice({ text }: { text: string }) {
  return (
    <div className="viewport-notice">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="viewport-notice-icon">
        <path
          d="M10.3 3.4 1.9 17.9A2 2 0 0 0 3.6 21h16.8a2 2 0 0 0 1.7-3.1L13.7 3.4a2 2 0 0 0-3.4 0Z"
          fill="currentColor"
        />
        <path
          d="M12 9v4.5m0 3.4v.1"
          stroke="var(--color-notice)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
      {text}
    </div>
  )
}

/** The viewport's one toaster, pinned inside the viewport rather than the window. */
export function ViewportToaster() {
  return (
    <Toaster
      id={TOASTER}
      position="bottom-center"
      offset={16}
      mobileOffset={16}
      gap={8}
      visibleToasts={2}
      className="viewport-toaster"
      containerAriaLabel="Viewport notices"
      style={{ '--width': 'min(480px, calc(100% - 24px))' } as CSSProperties}
    />
  )
}
