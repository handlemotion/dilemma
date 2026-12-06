import { NumberField as Field } from '@base-ui/react/number-field'
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

/** A scrub in progress: each value previews live until the release keeps it or a cancel drops it. */
export interface ScrubEdit {
  preview(value: number): void
  finish(commit: boolean): void
}

/**
 * The house number field, on Base UI's NumberField: type a value, step it with the arrow keys,
 * or drag the grip at its end to scrub. Alt moves a tenth of a step and Shift ten steps. Escape
 * drops a scrub or what was typed.
 */
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  prefix,
  unit,
  onCommit,
  onScrub,
  onFocus,
}: {
  label: string
  value: number
  min?: number
  max?: number
  /** How far one arrow press or one pixel of scrub moves the value. */
  step?: number
  /** The fraction digits shown and kept. Zero keeps whole numbers, like frames. */
  decimals?: number
  prefix?: string
  unit?: string
  onCommit(value: number): void
  /** Starts a live preview when a scrub first moves. Without it, the release commits. */
  onScrub?(): ScrubEdit
  onFocus?(): void
}) {
  const [scrubbed, setScrubbed] = useState<number | null>(null)
  // Base UI shows the value again on its next render, so dropping typed text asks for one.
  const [, setReverted] = useState(0)
  const latest = useRef<number | null>(null)
  const edit = useRef<ScrubEdit | null>(null)
  const cancelled = useRef(false)
  const reverting = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => () => edit.current?.finish(false), [])

  function cancelScrub() {
    edit.current?.finish(false)
    edit.current = null
    latest.current = null
    cancelled.current = true
    setScrubbed(null)
  }

  // Escape leaves pointer lock before the page sees the key, so losing the lock cancels too.
  useLayoutEffect(() => {
    if (scrubbed === null) return
    const onLockChange = () => {
      if (!document.pointerLockElement && latest.current !== null) cancelScrub()
    }
    document.addEventListener('pointerlockchange', onLockChange)
    return () => document.removeEventListener('pointerlockchange', onLockChange)
  }, [scrubbed === null])

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const field = event.currentTarget
    if (event.key === 'Escape') {
      event.preventDefault()
      if (latest.current !== null) return cancelScrub()
      reverting.current = true
      field.blur()
      reverting.current = false
      setReverted((count) => count + 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      field.blur()
    } else if (event.key === ',' && decimals > 0 && !field.value.includes('.')) {
      // Keyboards whose numpad types a comma still enter a decimal point.
      event.preventDefault()
      const end = field.value.length
      field.setRangeText('.', field.selectionStart ?? end, field.selectionEnd ?? end, 'end')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  return (
    <Field.Root
      className="inspector-field"
      value={scrubbed ?? value}
      min={min}
      max={max}
      step={step}
      smallStep={Math.max(step / 10, 10 ** -decimals)}
      largeStep={step * 10}
      format={{ maximumFractionDigits: decimals, useGrouping: false, signDisplay: 'negative' }}
      locale="en-US"
      onValueChange={(next, details) => {
        if (reverting.current) return details.cancel()
        // Typed text stays in the input until it is committed; arrow keys commit at once.
        if (details.reason !== 'scrub') return
        if (cancelled.current || next === null) return details.cancel()
        if (onScrub) {
          edit.current ??= onScrub()
          edit.current.preview(next)
        }
        latest.current = next
        setScrubbed(next)
      }}
      onValueCommitted={(next, details) => {
        if (details.reason === 'scrub') {
          const scrubbedTo = latest.current
          const wasCancelled = cancelled.current
          latest.current = null
          cancelled.current = false
          if (wasCancelled || scrubbedTo === null) return
          // Leave the field before the commit re-renders it, so nothing is typed into it by accident.
          input.current?.blur()
          if (edit.current) edit.current.finish(true)
          else if (scrubbedTo !== value) onCommit(scrubbedTo)
          edit.current = null
          setScrubbed(null)
        } else if (next !== null && Number.isFinite(next) && next !== value) {
          onCommit(next)
        }
      }}
    >
      {prefix && (
        <span aria-hidden="true" className="w-6 shrink-0 pl-2 text-[11px] font-medium text-muted">
          {prefix}
        </span>
      )}
      <Field.Input
        ref={input}
        aria-label={label}
        title={label}
        data-prefixed={prefix ? '' : undefined}
        onFocus={(event) => {
          onFocus?.()
          event.currentTarget.select()
        }}
        onKeyDown={onKeyDown}
      />
      {unit && (
        <span aria-hidden="true" className="shrink-0 text-muted">
          {unit}
        </span>
      )}
      <Field.ScrubArea
        className="inspector-scrub"
        title={`Drag to adjust ${label.toLowerCase()}`}
        // Whole numbers move one per few pixels, so a frame is easy to land on.
        pixelSensitivity={decimals ? 1 : 4}
      >
        <Field.ScrubAreaCursor className="h-3.5 w-[3px] rounded-full bg-accent shadow-[0_0_0_1px_rgb(0_0_0/0.6)]" />
      </Field.ScrubArea>
    </Field.Root>
  )
}
