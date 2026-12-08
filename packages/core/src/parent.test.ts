import { expect, it } from 'vitest'
import {
  addParentSpan,
  removeCharacter,
  removeParentSpan,
  setClipTiming,
  setParentSpan,
} from './commands.ts'
import {
  DOCUMENT_VERSION,
  emptyDocument,
  type Character,
  type Clip,
  type DilemmaDocument,
} from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import { canParent, parentSpanAt, validParenting, type ParentSpan } from './parent.ts'

const rest = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const

function object(id: string, joints: number, uri = 'primitive:cube'): Character {
  return {
    id,
    name: id,
    source: { uri },
    skeleton: {
      joints: Array.from({ length: joints }, (_, i) => ({
        id: `${id}${i}`,
        name: `${id}${i}`,
        parent: i - 1,
        rest: structuredClone(rest) as never,
      })),
    },
  }
}

const take = (id: string, characterId: string): Clip => ({
  id,
  name: id,
  characterId,
  fps: 30,
  start: 0,
  end: 60,
  tracks: [],
})

function scene(): DilemmaDocument {
  return {
    ...emptyDocument(),
    characters: [object('body', 4, 'body.glb'), object('cube', 1), object('tray', 1)],
    clips: [take('walk', 'body'), take('carry', 'cube'), take('hold', 'tray')],
  }
}

const span = (id: string, start: number, end: number, joint = 3): ParentSpan => ({
  id,
  start,
  end,
  characterId: 'body',
  joint,
  offset: { position: [0, -0.1, 0], rotation: [0, 0, 0, 1] },
})

const spans = (editor: Editor) =>
  editor.getState().doc.clips.find(({ id }) => id === 'carry')?.parents

it('adds, edits and removes parent spans, each one undo step', () => {
  const editor = new Editor(scene())
  editor.run(addParentSpan('carry', span('left', 30, 60, 2)))
  editor.run(setParentSpan('carry', span('left', 30, 44, 2)))
  editor.run(addParentSpan('carry', span('right', 10, 29)))
  // Kept in start order, so the solve can walk them.
  expect(spans(editor)?.map(({ id }) => id)).toEqual(['right', 'left'])
  expect(parentSpanAt(editor.getState().doc.clips[1], 44)?.id).toBe('left')
  expect(parentSpanAt(editor.getState().doc.clips[1], 45)).toBeUndefined()
  editor.run(removeParentSpan('carry', 'right'))
  editor.run(removeParentSpan('carry', 'left'))
  expect(spans(editor)).toBeUndefined()
  for (let step = 0; step < 4; step++) editor.undo()
  expect(spans(editor)).toEqual([span('left', 30, 60, 2)])
  editor.undo()
  expect(spans(editor)).toBeUndefined()
})

it('refuses spans that overlap, leave the clip, use part frames or ride on nothing', () => {
  const editor = new Editor(scene())
  editor.run(addParentSpan('carry', span('a', 10, 20)))
  const refused: ParentSpan[] = [
    span('b', 20, 30),
    span('b', 50, 61),
    span('b', 30.5, 40),
    span('b', 40, 30),
    span('b', 30, 40, 4),
    { ...span('b', 30, 40), characterId: 'cube' },
    { ...span('b', 30, 40), characterId: 'gone' },
    { ...span('b', 30, 40), offset: { position: [0, 0, 0], rotation: [0, 0, 0, 2] } },
  ]
  for (const entry of refused) expect(() => editor.run(addParentSpan('carry', entry))).toThrow()
  expect(() => editor.run(addParentSpan('carry', span('a', 30, 40)))).toThrow('exists')
  expect(() => editor.run(addParentSpan('walk', span('b', 30, 40)))).toThrow()
  // A prop that rides can't carry another, so props always solve after what carries them.
  expect(() =>
    editor.run(addParentSpan('hold', { ...span('b', 0, 5, 0), characterId: 'cube' })),
  ).toThrow()
  editor.run(addParentSpan('carry', { ...span('b', 30, 40, 0), characterId: 'tray' }))
  expect(() => editor.run(addParentSpan('hold', span('c', 0, 5)))).toThrow()
  expect(() => editor.run(setClipTiming('carry', { end: 35 }))).toThrow('parent spans')
  expect(canParent(object('lens', 1, 'primitive:camera'))).toBe(false)
})

it('lets go of a removed object, and undo brings the spans back', () => {
  const editor = new Editor(scene())
  editor.run(addParentSpan('carry', span('a', 10, 20)))
  editor.run(addParentSpan('carry', { ...span('b', 30, 40, 0), characterId: 'tray' }))
  const before = editor.getState().doc
  editor.run(removeCharacter('body'))
  expect(spans(editor)?.map(({ id }) => id)).toEqual(['b'])
  expect(validParenting(editor.getState().doc)).toBe(true)
  editor.undo()
  expect(editor.getState().doc).toEqual(before)
})

it.each([DOCUMENT_VERSION])(
  'loads a version-%i scene, whose props ride on nothing, and saves spans as they are',
  (version) => {
    const raw = { ...scene(), version }
    const doc = migrate(structuredClone(raw))
    expect(doc.version).toBe(DOCUMENT_VERSION)
    expect(doc.clips).toEqual(raw.clips)
    const editor = new Editor(doc)
    editor.run(addParentSpan('carry', span('a', 10, 20)))
    const saved = editor.getState().doc
    expect(migrate(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    const overlapping = structuredClone(saved)
    overlapping.clips[1]!.parents!.push(span('b', 15, 25))
    expect(() => migrate(overlapping)).toThrow('invalid')
  },
)
