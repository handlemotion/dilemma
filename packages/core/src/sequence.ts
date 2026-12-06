/**
 * The edit: shots played back to back. Edit frames count from 0 at the first frame of the
 * first shot; each shot maps its edit frames onto its own span of scene frames.
 */

import type { Command } from './commands.ts'
import { FIRST_SHOT_NAME, type DilemmaDocument, type Shot } from './document.ts'

export function shotLength(shot: Shot): number {
  return shot.end - shot.start + 1
}

/** Frames in the whole edit. */
export function sequenceLength(shots: readonly Shot[]): number {
  let length = 0
  for (const shot of shots) length += shotLength(shot)
  return length
}

/** The edit frame a shot starts on. */
export function shotEditStart(shots: readonly Shot[], index: number): number {
  let frame = 0
  for (let i = 0; i < index && i < shots.length; i++) frame += shotLength(shots[i]!)
  return frame
}

export interface SequencePosition {
  index: number
  shot: Shot
  /** Frames from the start of the shot. */
  offset: number
  sceneFrame: number
}

/** The shot under an edit frame. Frames past either end clamp to the first or last frame. */
export function sequencePosition(
  shots: readonly Shot[],
  editFrame: number,
): SequencePosition | null {
  if (!shots.length) return null
  let start = 0
  const frame = Math.max(0, Math.round(editFrame))
  for (let index = 0; index < shots.length; index++) {
    const shot = shots[index]!
    const length = shotLength(shot)
    if (frame < start + length || index === shots.length - 1) {
      const offset = Math.min(length - 1, frame - start)
      return { index, shot, offset, sceneFrame: shot.start + offset }
    }
    start += length
  }
  return null
}

/** The edit frame showing a scene frame inside a given shot, clamped to the shot. */
export function editFrameOf(shots: readonly Shot[], shotId: string, sceneFrame: number): number {
  const index = shots.findIndex(({ id }) => id === shotId)
  const shot = shots[index]
  if (!shot) return 0
  const offset = Math.min(shotLength(shot) - 1, Math.max(0, Math.round(sceneFrame) - shot.start))
  return shotEditStart(shots, index) + offset
}

/**
 * The order the edit takes while a shot is dragged with its centre at edit frame `centre`. The
 * shot passes a neighbour once its centre crosses the neighbour's centre, both measured in the
 * edit as it was before the drag.
 */
export function reorderShots(shots: readonly Shot[], id: string, centre: number): Shot[] {
  const moving = shots.find((shot) => shot.id === id)
  if (!moving) return [...shots]
  let index = 0
  let start = 0
  for (const shot of shots) {
    const length = shotLength(shot)
    if (shot.id !== id && start + length / 2 < centre) index++
    start += length
  }
  const rest = shots.filter((shot) => shot.id !== id)
  rest.splice(index, 0, moving)
  return rest
}

export function validShots(shots: readonly Shot[]): boolean {
  const ids = new Set<string>()
  for (const shot of shots) {
    if (
      !shot.id ||
      ids.has(shot.id) ||
      typeof shot.name !== 'string' ||
      !Number.isInteger(shot.start) ||
      !Number.isInteger(shot.end) ||
      shot.start > shot.end
    )
      return false
    ids.add(shot.id)
  }
  return true
}

/** The next free name in the SH010, SH020 numbering. */
export function nextShotName(shots: readonly Shot[]): string {
  let highest = 0
  for (const { name } of shots) {
    const match = /^SH(\d+)$/.exec(name)
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  if (!highest)
    return shots.length ? `SH${String((shots.length + 1) * 10).padStart(3, '0')}` : FIRST_SHOT_NAME
  return `SH${String(Math.floor(highest / 10) * 10 + 10).padStart(3, '0')}`
}

/** Replace the edit. Every shot edit (trim, split, move, rename, delete) goes through here. */
export function setShots(label: string, shots: Shot[]): Command {
  return {
    label,
    apply(doc: DilemmaDocument) {
      if (!validShots(shots))
        throw new Error('Each shot needs a unique id and a whole-frame range.')
      return { doc: { ...doc, shots }, inverse: setShots(label, doc.shots) }
    },
  }
}

function shotIndex(doc: DilemmaDocument, id: string): number {
  const index = doc.shots.findIndex((shot) => shot.id === id)
  if (index < 0) throw new Error(`Shot ${id} does not exist.`)
  return index
}

function replaced(shots: readonly Shot[], index: number, ...next: Shot[]): Shot[] {
  return [...shots.slice(0, index), ...next, ...shots.slice(index + 1)]
}

/** Cut a shot in two at a scene frame. The frame starts the new second shot. */
export function splitShot(id: string, sceneFrame: number, newId: string): Command {
  return {
    label: 'Split shot',
    apply(doc) {
      const index = shotIndex(doc, id)
      const shot = doc.shots[index]!
      if (!Number.isInteger(sceneFrame) || sceneFrame <= shot.start || sceneFrame > shot.end)
        throw new Error('Split inside the shot, after its first frame.')
      const second = { id: newId, name: nextShotName(doc.shots), start: sceneFrame, end: shot.end }
      return setShots(
        'Split shot',
        replaced(doc.shots, index, { ...shot, end: sceneFrame - 1 }, second),
      ).apply(doc)
    },
  }
}

/** Ripple trim: move one edge of a shot; the shots after it slide to stay back to back. */
export function trimShot(id: string, edge: 'start' | 'end', sceneFrame: number): Command {
  return {
    label: 'Trim shot',
    apply(doc) {
      const index = shotIndex(doc, id)
      const shot = doc.shots[index]!
      const next = { ...shot, [edge]: Math.round(sceneFrame) }
      if (next.start > next.end) throw new Error('A shot keeps at least one frame.')
      return setShots('Trim shot', replaced(doc.shots, index, next)).apply(doc)
    },
  }
}

/** Move a shot to a new place in the edit. */
export function moveShot(id: string, toIndex: number): Command {
  return {
    label: 'Move shot',
    apply(doc) {
      const index = shotIndex(doc, id)
      const shots = doc.shots.filter((shot) => shot.id !== id)
      const target = Math.max(0, Math.min(shots.length, Math.round(toIndex)))
      shots.splice(target, 0, doc.shots[index]!)
      return setShots('Move shot', shots).apply(doc)
    },
  }
}

/** Ripple delete: later shots close the gap. */
export function removeShot(id: string): Command {
  return {
    label: 'Delete shot',
    apply(doc) {
      shotIndex(doc, id)
      return setShots(
        'Delete shot',
        doc.shots.filter((shot) => shot.id !== id),
      ).apply(doc)
    },
  }
}

export function renameShot(id: string, name: string): Command {
  return {
    label: 'Rename shot',
    apply(doc) {
      const index = shotIndex(doc, id)
      const trimmed = name.trim()
      if (!trimmed) throw new Error('Give the shot a name.')
      return setShots(
        'Rename shot',
        replaced(doc.shots, index, { ...doc.shots[index]!, name: trimmed }),
      ).apply(doc)
    },
  }
}
