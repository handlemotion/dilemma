/**
 * A short ring buffer of editing events for debugging gestures that go wrong,
 * such as a drag that snaps back. Read it from the console as
 * `__dilemmaLog` or call `dilemmaLog()` for a table.
 */
export interface DebugEntry {
  time: number
  event: string
  data?: unknown
}

const LIMIT = 300
const entries: DebugEntry[] = []

export function debugLog(event: string, data?: unknown): void {
  entries.push({ time: Math.round(performance.now()), event, data })
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT)
  if (import.meta.env.DEV) console.debug(`[dilemma] ${event}`, data ?? '')
}

export function debugEntries(): readonly DebugEntry[] {
  return entries
}

if (typeof window !== 'undefined') {
  Object.assign(window, {
    __dilemmaLog: entries,
    dilemmaLog: () =>
      console.table(
        entries.map(({ time, event, data }) => ({ time, event, data: JSON.stringify(data) })),
      ),
  })
}
