import { controlJoint, type ControlId } from './rig.ts'
import type { Command } from './commands.ts'
import { emptyDocument, type Clip, type DilemmaDocument } from './document.ts'

/** A joint on a character. Selection points at document data, it is not part of it. */
export interface JointRef {
  characterId: string
  joint: number
  control?: ControlId
}

export interface Selection {
  joints: JointRef[]
  /** Whole objects, picked by their character id. Never set together with joints. */
  objects: string[]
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
  /** Last chosen take for each object in the scene. */
  sceneClips: ReadonlyMap<string, string>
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
 * to change the document is `run`. History retains structurally shared document revisions.
 */
export class Editor {
  private state: EditorState
  private revisions: Pick<EditorState, 'doc' | 'playhead' | 'selection'>[] = []
  private listeners = new Set<Listener>()

  constructor(doc: DilemmaDocument = emptyDocument()) {
    this.state = {
      doc,
      selection: { joints: [], objects: [] },
      playhead: { clipId: null, frame: doc.sceneTiming.start },
      sceneClips: new Map(),
      canUndo: false,
      canRedo: false,
      history: { steps: [], current: 0 },
    }
    this.revisions.push({ doc, playhead: this.state.playhead, selection: this.state.selection })
  }

  getState(): EditorState {
    return this.state
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  run(command: Command, playhead = this.state.playhead): void {
    const { doc } = command.apply(this.state.doc)
    const { current, steps } = this.state.history
    this.revisions.length = current + 1
    this.commit(
      {
        doc,
        playhead,
        history: { steps: [...steps.slice(0, current), command.label], current: current + 1 },
      },
      true,
    )
  }

  revision(index: number) {
    return this.revisions[index]
  }

  /** A new manual pose edit starts a new branch even before it is keyed. */
  discardRedo(): void {
    const { current, steps } = this.state.history
    if (current === steps.length) return
    this.revisions.length = current + 1
    this.commit({ history: { current, steps: steps.slice(0, current) } })
  }

  undo(): boolean {
    return this.jump(this.state.history.current - 1, false)
  }

  redo(): boolean {
    return this.jump(this.state.history.current + 1, false)
  }

  jump(current: number, restoreContext = true): boolean {
    const revision = this.revision(current)
    if (!revision || (!restoreContext && current === this.state.history.current)) return false
    this.commit({
      ...(restoreContext ? revision : { doc: revision.doc }),
      history: { steps: this.state.history.steps, current },
    })
    return true
  }

  load(doc: DilemmaDocument): void {
    this.revisions.length = 0
    this.commit(
      {
        doc,
        selection: { joints: [], objects: [] },
        playhead: firstPlayhead(doc),
        sceneClips: new Map(),
        history: { steps: [], current: 0 },
      },
      true,
    )
  }

  /** Select joints and controls. Any picked objects are let go. */
  select(joints: JointRef[]): void {
    this.commit({ selection: { joints, objects: [] } })
  }

  /** Select whole objects by character id. Any picked joints are let go. */
  selectObjects(objects: string[]): void {
    this.commit({ selection: { joints: [], objects } })
  }

  setPlayhead(playhead: Partial<Playhead>): void {
    const next = { ...this.state.playhead, ...playhead }
    next.frame = Math.round(next.frame)
    if (next.clipId === this.state.playhead.clipId && next.frame === this.state.playhead.frame) {
      return
    }
    this.commit({ playhead: next })
  }

  private commit(patch: Partial<EditorState>, record = false): void {
    const history = patch.history ?? this.state.history
    const next: EditorState = {
      ...this.state,
      ...patch,
      canUndo: history.current > 0,
      canRedo: history.current < history.steps.length,
    }
    if (patch.doc) {
      next.selection = pruneSelection(next.selection, next.doc)
      const clip = next.doc.clips.find(({ id }) => id === next.playhead.clipId)
      const needsFallback = next.playhead.clipId !== null || !this.state.doc.clips.length
      const clipId = clip?.id ?? (needsFallback ? (next.doc.clips[0]?.id ?? null) : null)
      const { start, end } = next.doc.sceneTiming
      const frame = Math.min(end, Math.max(start, Math.round(next.playhead.frame)))
      if (clipId !== next.playhead.clipId || frame !== next.playhead.frame)
        next.playhead = { clipId, frame }
    }
    if (patch.doc || next.playhead.clipId !== this.state.playhead.clipId) {
      const active = next.doc.clips.find((clip) => clip.id === next.playhead.clipId)
      if (active && next.sceneClips.get(active.characterId) !== active.id)
        next.sceneClips = new Map(next.sceneClips).set(active.characterId, active.id)
    }
    if (record)
      this.revisions.push({ doc: next.doc, playhead: next.playhead, selection: next.selection })
    this.state = next
    for (const listener of this.listeners) listener(next)
  }
}

function firstPlayhead(doc: DilemmaDocument): Playhead {
  const clip = doc.clips[0]
  return { clipId: clip?.id ?? null, frame: doc.sceneTiming.start }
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
  const objects = selection.objects.filter((id) => doc.characters.some((c) => c.id === id))
  if (objects.length !== selection.objects.length) changed = true
  return changed ? { joints, objects } : selection
}

/** Resolve an object's take even while another object is being edited. */
export function sceneClip(
  state: Pick<EditorState, 'doc' | 'sceneClips'>,
  characterId: string,
): Clip | undefined {
  const id = state.sceneClips.get(characterId)
  return (
    state.doc.clips.find((clip) => clip.characterId === characterId && clip.id === id) ??
    state.doc.clips.find((clip) => clip.characterId === characterId)
  )
}
