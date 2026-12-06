// Work kept aside while the project has unsaved changes, so a crash, a power cut or a
// reload loses at most a few seconds. It lives in the app's own folder, never beside or
// over the user's project file, and it is cleared once the work is saved or the app is
// left cleanly. A clean save or exit is marked with a time: a recovery kept before that
// time is stale and never offered.
import fs from 'node:fs/promises'
import path from 'node:path'
import { missing, setAside, writeWholeSoon } from './atomic.ts'

export interface Recovered {
  /** When the work was kept, in ms since the epoch. */
  savedAt: number
  /** The project file the work belongs to, or null if it was never saved. */
  projectPath: string | null
  doc: unknown
}

export class Recovery {
  readonly file: string
  readonly cleanFile: string
  /** Writes and clears run one after another, in the order they were asked for. */
  #queue: Promise<unknown> = Promise.resolve()
  #cleanAt = 0
  readonly #now: () => number

  constructor(dir: string, now: () => number = Date.now) {
    this.file = path.join(dir, 'recovery.json')
    this.cleanFile = path.join(dir, 'recovery-clean.json')
    this.#now = now
  }

  #then<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run)
    this.#queue = next.catch(() => undefined)
    return next
  }

  /** Keep the work aside, replacing what was kept before. */
  keep(doc: unknown, projectPath: string | null): Promise<void> {
    return this.#then(async () => {
      // (always later than the last clean save, even within the same millisecond)
      const savedAt = Math.max(this.#now(), this.#cleanAt + 1)
      const kept: Recovered = { savedAt, projectPath, doc }
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await writeWholeSoon(this.file, JSON.stringify(kept), 0o600)
    })
  }

  /** The work was saved, or let go of on purpose: mark the time and drop what was kept. */
  clear(): Promise<void> {
    return this.#then(async () => {
      this.#cleanAt = Math.max(this.#now(), this.#cleanAt)
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await writeWholeSoon(this.cleanFile, JSON.stringify({ cleanAt: this.#cleanAt }))
      await fs.rm(this.file, { force: true })
    })
  }

  /**
   * Move what was kept out of the way, as `recovery-<when>.json` beside it, where no later
   * keep or clear touches it: for work that could not be restored. Where it went, or null.
   */
  setAside(): Promise<string | null> {
    return this.#then(async () => {
      const aside = this.file.replace(/\.json$/, `-${this.#now()}.json`)
      try {
        await fs.rename(this.file, aside)
        return aside
      } catch (error) {
        if (missing(error)) return null
        throw error
      }
    })
  }

  /**
   * Work kept after the last clean save or exit, to offer back at launch. A recovery file
   * that is stale is removed; one that cannot be read is set aside, never written over.
   */
  pending(): Promise<Recovered | null> {
    return this.#then(async () => {
      const cleanAt = await this.#readCleanAt()
      this.#cleanAt = Math.max(this.#cleanAt, cleanAt)
      let text: string
      try {
        text = await fs.readFile(this.file, 'utf8')
      } catch (error) {
        if (missing(error)) return null
        throw error
      }
      const kept = parse(text)
      if (!kept) {
        setAside(this.file, this.#now())
        return null
      }
      if (kept.savedAt <= cleanAt) {
        await fs.rm(this.file, { force: true })
        return null
      }
      return kept
    })
  }

  async #readCleanAt(): Promise<number> {
    try {
      const { cleanAt } = JSON.parse(await fs.readFile(this.cleanFile, 'utf8')) as {
        cleanAt?: unknown
      }
      return typeof cleanAt === 'number' && Number.isFinite(cleanAt) ? cleanAt : 0
    } catch {
      return 0
    }
  }
}

function parse(text: string): Recovered | null {
  try {
    const kept = JSON.parse(text) as Partial<Recovered> | null
    if (
      !kept ||
      typeof kept.savedAt !== 'number' ||
      !Number.isFinite(kept.savedAt) ||
      (kept.projectPath !== null && typeof kept.projectPath !== 'string') ||
      typeof kept.doc !== 'object' ||
      kept.doc === null
    )
      return null
    return { savedAt: kept.savedAt, projectPath: kept.projectPath, doc: kept.doc }
  } catch {
    return null
  }
}
