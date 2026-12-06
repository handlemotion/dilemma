import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autosaver } from './autosave.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('autosaver', () => {
  it('writes once edits have been idle for a while', () => {
    const write = vi.fn()
    const saver = autosaver(write, { idle: 1000, every: 10_000 })
    saver.edited()
    vi.advanceTimersByTime(600)
    saver.edited()
    vi.advanceTimersByTime(600)
    expect(write).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(write).toHaveBeenCalledTimes(1)
    saver.stop()
  })

  it('writes periodically while edits never settle', () => {
    const write = vi.fn()
    const saver = autosaver(write, { idle: 1000, every: 5000 })
    for (let t = 0; t < 12_000; t += 500) {
      saver.edited()
      vi.advanceTimersByTime(500)
    }
    expect(write).toHaveBeenCalledTimes(2)
    saver.stop()
  })

  it('writes nothing when nothing changed since the last write', () => {
    const write = vi.fn()
    const saver = autosaver(write, { idle: 1000, every: 5000 })
    saver.edited()
    vi.advanceTimersByTime(60_000)
    expect(write).toHaveBeenCalledTimes(1)
    saver.stop()
  })

  it('drops a waiting write once the project is saved', () => {
    const write = vi.fn()
    const saver = autosaver(write, { idle: 1000, every: 5000 })
    saver.edited()
    saver.saved()
    vi.advanceTimersByTime(60_000)
    expect(write).not.toHaveBeenCalled()
    saver.stop()
  })
})
