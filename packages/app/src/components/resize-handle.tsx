import { useRef, type CSSProperties } from 'react'

export function ResizeHandle({
  label,
  vertical = false,
  growsPositive = false,
  sizeOf,
  setSize,
  className = '',
  style,
}: {
  label: string
  vertical?: boolean
  growsPositive?: boolean
  sizeOf(target: HTMLElement): number
  setSize(size: number | undefined, target: HTMLElement): void
  className?: string
  style?: CSSProperties
}) {
  const drag = useRef<{ pointer: number; origin: number; size: number; moved: boolean } | null>(
    null,
  )
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      title="Drag to resize. Click to reset."
      style={style}
      className={`pointer-events-auto absolute z-10 touch-none outline-none before:pointer-events-none before:absolute before:transition-colors before:duration-150 before:ease-out before:content-[''] hover:before:bg-accent data-resizing:before:bg-accent focus-visible:before:bg-accent ${
        vertical
          ? `inset-y-0 w-2 cursor-col-resize before:inset-y-0 before:w-px ${growsPositive ? '-right-1 before:right-[3px]' : '-left-1 before:left-[3px]'}`
          : 'inset-x-0 -top-1 h-2 cursor-row-resize before:inset-x-0 before:h-px before:top-1'
      } ${className}`}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault()
        const origin = vertical ? event.clientX : event.clientY
        drag.current = {
          pointer: event.pointerId,
          origin,
          size: sizeOf(event.currentTarget),
          moved: false,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.dataset.resizing = ''
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointer !== event.pointerId) return
        const current = vertical ? event.clientX : event.clientY
        const delta = growsPositive ? current - drag.current.origin : drag.current.origin - current
        if (!drag.current.moved && Math.abs(delta) < 3) return
        drag.current.moved = true
        setSize(drag.current.size + delta, event.currentTarget)
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointer !== event.pointerId) return
        const current = vertical ? event.clientX : event.clientY
        if (!drag.current.moved && Math.abs(drag.current.origin - current) < 3) {
          setSize(undefined, event.currentTarget)
        }
      }}
      onLostPointerCapture={(event) => {
        delete event.currentTarget.dataset.resizing
        drag.current = null
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          setSize(undefined, event.currentTarget)
          return
        }
        const positive = vertical ? 'ArrowRight' : 'ArrowDown'
        const negative = vertical ? 'ArrowLeft' : 'ArrowUp'
        if (event.key !== positive && event.key !== negative) return
        event.preventDefault()
        const delta = (event.key === positive) === growsPositive ? 16 : -16
        setSize(sizeOf(event.currentTarget) + delta, event.currentTarget)
      }}
    />
  )
}
