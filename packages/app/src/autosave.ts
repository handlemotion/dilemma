/** How long the document sits still after an edit before it is kept aside. */
export const AUTOSAVE_IDLE_MS = 3000
/** How often it is kept aside anyway while edits keep coming, as in a long drag. */
export const AUTOSAVE_EVERY_MS = 30_000

export interface Autosaver {
  /** The document changed: keep it once it is idle, or at the next periodic write. */
  edited(): void
  /** What is open now is saved, or let go of: nothing is waiting to be kept. */
  saved(): void
  stop(): void
}

/**
 * Calls `write` once edits settle, and every `every` ms while they don't, but only when
 * something changed since the last write.
 */
export function autosaver(
  write: () => void,
  { idle = AUTOSAVE_IDLE_MS, every = AUTOSAVE_EVERY_MS } = {},
): Autosaver {
  let waiting = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(idleTimer)
    if (!waiting) return
    waiting = false
    write()
  }
  const periodic = setInterval(flush, every)
  return {
    edited() {
      waiting = true
      clearTimeout(idleTimer)
      idleTimer = setTimeout(flush, idle)
    },
    saved() {
      waiting = false
      clearTimeout(idleTimer)
    },
    stop() {
      clearTimeout(idleTimer)
      clearInterval(periodic)
    },
  }
}
