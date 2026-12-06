import { controlJoint, type ControlId } from './rig.ts'
import type { Command } from './commands.ts'
import { emptyDocument, type DilemmaDocument } from './document.ts'

/** A joint on a character. Selection points at document data, it is not part of it. */
export interface JointRef {
  characterId: string
  joint: number
  control?: ControlId
}

export interface Selection {
  joints: JointRef[]
}

export interface Playhead {
  clipId: string | null
  /** Integer frame against the clip's fps. */
  frame: number
}

export interface EditorState {
  doc: DilemmaDocument
  selection: Selection
  playhead: Playhead
  canUndo: boolean
  canRedo: boolean
  /** Every step in the command log, oldest first. Steps from `current` on are undone. */
  history: History
}

export interface History {
  steps: readonly string[]
  current: number
}

type Listener = (state: EditorState) => void

/**
 * Owns the document, the command log, selection and playhead. The only way
 * to change the document is `run`. Undo and redo replay inverses from the log.
 */
export class Editor {
  private state: EditorState
  private undoStack: { label: string; inverse: Command }[] = []
  private redoStack: { label: string; command: Command }[] = []
  private listeners = new Set<Listener>()

  constructor(doc: DilemmaDocument = emptyDocument()) {
    this.state = {
      doc,
      selection: { joints: [] },
      playhead: { clipId: null, frame: doc.sceneTiming.start },
      canUndo: false,
      canRedo: false,
      history: { steps: [], current: 0 },
    }
  }

  getState(): EditorState {
    return this.state
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  run(command: Command): void {
    const { doc, inverse } = command.apply(this.state.doc)
    this.undoStack.push({ label: command.label, inverse })
    this.redoStack = []
    this.commit({ doc: doc })
  }

  undo(): boolean {
    const doc = this.step(-1, this.state.doc)
    if (!doc) return false
    this.commit({ doc })
    return true
  }

  redo(): boolean {
    const doc = this.step(1, this.state.doc)
    if (!doc) return false
    this.commit({ doc })
    return true
  }

  /** Undo or redo until `current` steps are applied, as one update. */
  jump(current: number): void {
    let doc = this.state.doc
    while (this.undoStack.length > current) doc = this.step(-1, doc)!
    while (this.undoStack.length < current && this.redoStack.length) doc = this.step(1, doc)!
    if (doc !== this.state.doc) this.commit({ doc })
  }

  private step(direction: 1 | -1, from: DilemmaDocument): DilemmaDocument | undefined {
    if (direction < 0) {
      const entry = this.undoStack.pop()
      if (!entry) return undefined
      const { doc, inverse } = entry.inverse.apply(from)
      this.redoStack.push({ label: entry.label, command: inverse })
      return doc
    }
    const entry = this.redoStack.pop()
    if (!entry) return undefined
    const { doc, inverse } = entry.command.apply(from)
    this.undoStack.push({ label: entry.label, inverse })
    return doc
  }

  /** Replace the whole document, as on open. Clears history. */
  load(doc: DilemmaDocument): void {
    this.undoStack = []
    this.redoStack = []
    this.commit({ doc, selection: { joints: [] }, playhead: firstPlayhead(doc) })
  }

  select(joints: JointRef[]): void {
    this.commit({ selection: { joints } })
  }

  setPlayhead(playhead: Partial<Playhead>): void {
    const next = { ...this.state.playhead, ...playhead }
    next.frame = Math.round(next.frame)
    if (next.clipId === this.state.playhead.clipId && next.frame === this.state.playhead.frame) {
      return
    }
    this.commit({ playhead: next })
  }

  private history(): History {
    const previous = this.state.history
    const steps = [
      ...this.undoStack.map(({ label }) => label),
      ...this.redoStack.map(({ label }) => label).toReversed(),
    ]
    const current = this.undoStack.length
    // Keep the same object when nothing changed, so selection changes do not redraw the bar.
    return current === previous.current &&
      steps.length === previous.steps.length &&
      steps.every((label, index) => label === previous.steps[index])
      ? previous
      : { steps, current }
  }

  private commit(patch: Partial<EditorState>): void {
    const next: EditorState = {
      ...this.state,
      ...patch,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      history: this.history(),
    }
    if (patch.doc) {
      next.selection = pruneSelection(next.selection, next.doc)
      const clip = next.doc.clips.find(({ id }) => id === next.playhead.clipId)
      if (!clip) {
        next.playhead = firstPlayhead(next.doc)
      } else {
        const frame = Math.min(clip.end, Math.max(clip.start, next.playhead.frame))
        if (frame !== next.playhead.frame) next.playhead = { clipId: clip.id, frame }
      }
    }
    this.state = next
    for (const listener of this.listeners) listener(next)
  }
}

function firstPlayhead(doc: DilemmaDocument): Playhead {
  const clip = doc.clips[0]
  return clip
    ? { clipId: clip.id, frame: clip.start }
    : { clipId: null, frame: doc.sceneTiming.start }
}

function pruneSelection(selection: Selection, doc: DilemmaDocument): Selection {
  let changed = false
  const joints = selection.joints.flatMap((ref) => {
    const character = doc.characters.find((c) => c.id === ref.characterId)
    if (!character || !character.skeleton.joints[ref.joint]) {
      changed = true
      return []
    }
    if (ref.control && controlJoint(character.skeleton, character.rig, ref.control) !== ref.joint) {
      changed = true
      return [{ characterId: ref.characterId, joint: ref.joint }]
    }
    return [ref]
  })
  return changed ? { joints } : selection
}
