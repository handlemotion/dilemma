import { describe, expect, it } from 'vitest'
import {
  addCharacter,
  storeTransformLayer,
  moveTransformEdge,
  retimeSpan,
  toggleTransformLayer,
  deleteClipKeys,
  deleteRotationKeys,
  deleteTransformKeys,
  removeCharacter,
  setAxisCurves,
  setClipTiming,
  setContact,
  setControlKey,
  setEffectorPin,
  setRig,
  setCharacterHidden,
  setJointRest,
  setLimbTargetKey,
  setRotationKey,
  setSceneTiming,
  setTransformKey,
  setTransformKeys,
} from './commands.ts'
import type { Contact } from './contact.ts'
import {
  DOCUMENT_VERSION,
  emptyDocument,
  isCamera,
  primitiveShape,
  type Character,
  type Clip,
} from './document.ts'
import { Editor } from './editor.ts'
import { DocumentVersionError, migrate } from './migrate.ts'
import { buildRig } from './rig.ts'

function character(id: string, joints = 3): Character {
  return {
    id,
    name: id,
    source: { uri: `${id}.glb` },
    skeleton: {
      joints: Array.from({ length: joints }, (_, i) => ({
        id: `j${i}`,
        name: `joint${i}`,
        parent: i - 1,
        rest: { translation: [0, i, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      })),
    },
  }
}

function clip(id: string, characterId: string): Clip {
  return { id, name: id, characterId, fps: 30, start: 0, end: 10, tracks: [] }
}

/** Deterministic PRNG so the random-command test is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('Editor', () => {
  it('upgrades v5 pins and round-trips an undoable contact range without losing the pins', () => {
    const editor = new Editor()
    const mannequin = character('demo', 4)
    const legacy = {
      ...mannequin,
      rig: { confirmed: true, joints: { hips: 0, leftFoot: 2, rightFoot: 3 } },
    }
    const pin = { position: [0, 6, 0], rotation: [0, 0, 0, 1] }
    const old = {
      ...emptyDocument(),
      version: 5,
      characters: [legacy],
      clips: [{ ...clip('walk', mannequin.id), pins: { rightFoot: pin } }],
    }
    editor.load(migrate(old))
    const pins = { 'leg.R/ik': pin }
    const initial = { ...clip('walk', mannequin.id), pins }
    expect(editor.getState().doc.clips[0]).toEqual(initial)
    expect(editor.getState().doc.characters[0]?.rig).toEqual(
      buildRig(mannequin.skeleton, { 'spine/hips': 0, 'leg.L/ik': 2, 'leg.R/ik': 3 }),
    )

    const plant: Contact = {
      id: 'left-plant',
      effector: 'leg.L/ik',
      start: 2,
      end: 5,
      anchor: { position: [0, 3, 0], rotation: [0, 0, 0, 1] },
    }
    editor.run(setContact(initial.id, plant.id, plant))
    editor.run(setContact(initial.id, plant.id, { ...plant, start: 4, end: 7 }))
    const revised = editor.getState().doc
    expect(() =>
      editor.run(setContact(initial.id, 'overlap', { ...plant, id: 'overlap' })),
    ).toThrow('cannot overlap')
    expect(() => editor.run(setClipTiming(initial.id, { end: 6 }))).toThrow('include all contacts')
    expect(editor.getState().doc).toBe(revised)
    expect(migrate(JSON.parse(JSON.stringify(revised)))).toEqual(revised)

    editor.undo()
    expect(editor.getState().doc.clips[0]?.contacts).toEqual([plant])
    editor.redo()
    expect(editor.getState().doc).toEqual(revised)
    editor.run(setContact(initial.id, plant.id))
    expect(editor.getState().doc.clips[0]).toMatchObject({ pins, contacts: [] })
  })

  it('changes clip timing without moving keys and clamps the playhead through undo and redo', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('walk', 'a')]))
    editor.run(setRotationKey('walk', 0, 4, [0, 0, 0, 1]))
    editor.run(setLimbTargetKey('walk', 2, 8, [1, 2, 3]))
    const before = editor.getState().doc

    expect(() => editor.run(setClipTiming('walk', { start: 5 }))).toThrow('include all keys')
    expect(() => editor.run(setClipTiming('walk', { end: 7 }))).toThrow('include all keys')
    expect(() => editor.run(setClipTiming('walk', { fps: 0 }))).toThrow('greater than zero')
    expect(editor.getState().doc).toBe(before)

    editor.setPlayhead({ frame: 10 })
    editor.run(setClipTiming('walk', { start: 2, end: 8, fps: 29.97 }))
    const revised = editor.getState().doc.clips[0]!
    expect(revised).toEqual({ ...before.clips[0], start: 2, end: 8, fps: 29.97 })
    expect(migrate(editor.getState().doc).clips[0]).toEqual(revised)
    expect(editor.getState().playhead.frame).toBe(10)

    editor.undo()
    expect(editor.getState().doc).toEqual(before)
    editor.setPlayhead({ frame: 0 })
    editor.redo()
    expect(editor.getState().doc.clips[0]).toEqual(revised)
    expect(editor.getState().playhead.frame).toBe(0)
  })

  it('undoes and redoes through the command log', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('c1', 'a')]))
    expect(editor.getState().doc.characters).toHaveLength(1)
    expect(editor.getState().playhead.clipId).toBe('c1')
    editor.undo()
    expect(editor.getState().doc).toEqual(emptyDocument())
    expect(editor.getState().playhead.clipId).toBeNull()
    editor.redo()
    expect(editor.getState().doc.clips[0]?.id).toBe('c1')
  })

  it('returns to the exact starting document after random commands and as many undos', () => {
    const random = mulberry32(7)
    const editor = new Editor()
    editor.run(addCharacter(character('base'), [clip('base-clip', 'base')]))
    const start = JSON.parse(JSON.stringify(editor.getState().doc))
    let next = 0
    let ran = 0
    while (ran < 200) {
      const ids = editor.getState().doc.characters.map((c) => c.id)
      if (ids.length > 0 && random() < 0.4) {
        editor.run(removeCharacter(ids[Math.floor(random() * ids.length)]!))
      } else {
        const id = `c${next++}`
        editor.run(
          addCharacter(character(id, 1 + Math.floor(random() * 5)), [clip(`${id}-clip`, id)]),
        )
      }
      ran++
    }
    for (let i = 0; i < 200; i++) expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(start)
  })

  it('keys independent transform channels and undoes their deletion in one step', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('walk', 'a')]))
    editor.run(setTransformKey('walk', 0, 2, { channel: 'translations', value: [1, 2, 3] }))
    editor.run(setRotationKey('walk', 0, 5, [0, 0, 0, 1]))
    editor.run(setTransformKey('walk', 0, 5, { channel: 'scales', value: [2, 3, 4] }))
    editor.run(setTransformKey('walk', 0, 2, { channel: 'translations', value: [4, 5, 6] }))
    const keyed = editor.getState().doc
    expect(keyed.clips[0]?.tracks).toEqual([
      {
        joint: 0,
        translations: { frames: [2], values: [4, 5, 6] },
        rotations: { frames: [5], values: [0, 0, 0, 1] },
        scales: { frames: [5], values: [2, 3, 4] },
      },
    ])

    editor.run(deleteTransformKeys('walk', [0], 5, 5))
    expect(editor.getState().doc.clips[0]?.tracks).toEqual([
      { joint: 0, translations: { frames: [2], values: [4, 5, 6] } },
    ])
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(keyed)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc.clips[0]?.tracks[0]?.translations?.values).toEqual([1, 2, 3])
  })

  it('keys several selected joints at one frame as one undoable edit', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('walk', 'a')]))
    const before = editor.getState().doc
    editor.run(
      setTransformKeys('walk', 5, [
        { joint: 0, key: { channel: 'translations', value: [1, 2, 3] } },
        { joint: 2, key: { channel: 'translations', value: [4, 5, 6] } },
      ]),
    )
    expect(editor.getState().doc.clips[0]?.tracks).toEqual([
      { joint: 0, translations: { frames: [5], values: [1, 2, 3] } },
      { joint: 2, translations: { frames: [5], values: [4, 5, 6] } },
    ])
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(before)
  })

  it('undoes the first transform key and its newly created clip together', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a')))
    const before = editor.getState().doc
    editor.run(setTransformKey(clip('walk', 'a'), 0, 7, { channel: 'scales', value: [2, 2, 2] }))
    expect(editor.getState().doc.clips[0]?.tracks[0]?.scales?.frames).toEqual([7])
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(before)
  })

  it('drops selected joints that no longer exist', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a')))
    editor.select([{ characterId: 'a', joint: 2 }])
    editor.undo()
    expect(editor.getState().selection.joints).toEqual([])
  })

  it('selects objects or joints, never both, and drops objects that no longer exist', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a')))
    editor.select([{ characterId: 'a', joint: 0 }])
    editor.selectObjects(['a'])
    expect(editor.getState().selection).toEqual({ joints: [], objects: ['a'] })
    editor.select([{ characterId: 'a', joint: 0 }])
    expect(editor.getState().selection.objects).toEqual([])
    editor.selectObjects(['a'])
    editor.undo()
    expect(editor.getState().selection.objects).toEqual([])
  })

  it('keeps the playhead on integer frames', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('c', 'a')]))
    editor.setPlayhead({ frame: 4.6 })
    expect(editor.getState().playhead.frame).toBe(5)
  })
})

describe('migrate', () => {
  it('scales a stored pass from its opposite edge across channels without changing the editable pass', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('c', 'a')]))
    for (const frame of [2, 5, 8])
      editor.run(setTransformKey('c', 0, frame, { channel: 'translations', value: [0, frame, 0] }))
    editor.run(
      setAxisCurves(
        'c',
        0,
        'scales',
        [[{ frame: 2, value: 1, interpolation: 'linear' }], [], []],
        'Key scale',
      ),
    )
    editor.run(storeTransformLayer('c', 'pass'))
    const before = editor.getState().doc
    // Three key columns need at least three frames.
    expect(() => editor.run(moveTransformEdge('c', { layerId: 'pass' }, 'start', 7))).toThrow()
    editor.run(moveTransformEdge('c', { layerId: 'pass' }, 'start', 5))
    const moved = editor.getState().doc.clips[0]!
    const track = moved.layers![0]!.tracks[0]!
    expect(track.translations?.frames).toEqual([5, 7, 8])
    expect(track.scales?.curves?.[0][0]?.frame).toBe(5)
    expect(moved.tracks).toEqual([])
    editor.undo()
    expect(editor.getState().doc).toEqual(before)
  })

  it('preserves v9 keys, validates stored layers and undoes muting', () => {
    const legacy = {
      ...emptyDocument(),
      version: 9,
      characters: [character('a')],
      clips: [clip('c', 'a')],
    }
    const editor = new Editor()
    editor.load(migrate(legacy))
    editor.run(setTransformKey('c', 0, 7, { channel: 'translations', value: [1, 2, 3] }))
    const keyed = editor.getState().doc
    editor.run(storeTransformLayer('c', 'pass'))
    const stored = editor.getState().doc
    expect(stored.clips[0]?.tracks).toEqual([])
    expect(stored.clips[0]?.layers?.[0]?.tracks).toEqual(keyed.clips[0]?.tracks)
    expect(migrate(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    expect(() => editor.run(setClipTiming('c', { end: 6 }))).toThrow()
    editor.run(toggleTransformLayer('c', 'pass'))
    expect(editor.getState().doc.clips[0]?.layers?.[0]?.muted).toBe(true)
    editor.undo()
    expect(editor.getState().doc).toEqual(stored)
    editor.undo()
    expect(editor.getState().doc).toEqual(keyed)
  })
  it('accepts the current version and rejects unknown ones', () => {
    expect(migrate(emptyDocument())).toEqual(emptyDocument())
    expect(() => migrate({ version: 99 })).toThrow(DocumentVersionError)
    expect(() => migrate({})).toThrow(DocumentVersionError)
    expect(() => migrate(null)).toThrow(DocumentVersionError)
  })

  it('hides and shows an object as one undoable step that survives a save', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('c', 'a')]))
    const shown = editor.getState().doc
    editor.run(setCharacterHidden('a', true))
    const hidden = editor.getState().doc
    expect(hidden.characters[0]?.hidden).toBe(true)
    expect(migrate(JSON.parse(JSON.stringify(hidden)))).toEqual(hidden)
    editor.undo()
    expect(editor.getState().doc).toEqual(shown)
    expect('hidden' in editor.getState().doc.characters[0]!).toBe(false)
    expect(() =>
      migrate({ ...hidden, characters: [{ ...hidden.characters[0], hidden: 'yes' }] }),
    ).toThrow()
  })

  it('round trips through JSON', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('a'), [clip('c', 'a')]))
    const doc = editor.getState().doc
    expect(migrate(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  })

  it('loads version-four FK and IK tracks and preserves them through independent rig edits', () => {
    const legacy = {
      ...emptyDocument(),
      version: 4,
      characters: [character('a', 4)],
      clips: [
        {
          ...clip('walk', 'a'),
          tracks: [{ joint: 0, translations: { frames: [1], values: [0, 2, 0] } }],
          limb: { tip: 3, targets: { frames: [3], values: [1, 2, 0] } },
        },
      ],
    }
    const doc = migrate(JSON.parse(JSON.stringify(legacy)))
    expect(doc.clips).toEqual(legacy.clips)
    const editor = new Editor(doc)
    const skeleton = doc.characters[0]!.skeleton
    editor.run(setRig('a', buildRig(skeleton, { 'spine/hips': 0, 'leg.L/ik': 3 })))
    editor.run(setEffectorPin('walk', 'leg.L/ik', { position: [1, 2, 0], rotation: [0, 0, 0, 1] }))
    editor.run(
      setControlKey('walk', 8, { channel: 'control', control: 'spine/hips', value: [0, 1, 0] }),
    )
    const posed = editor.getState().doc
    expect(migrate(JSON.parse(JSON.stringify(posed)))).toEqual(posed)
    expect(() => editor.run(setClipTiming('walk', { end: 7 }))).toThrow('include all keys')
    editor.run(deleteClipKeys('walk', [], 8, 8, { controls: ['spine/hips'] }))
    expect(editor.getState().doc.clips[0]?.pins).toEqual(posed.clips[0]?.pins)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(posed)
    for (let edit = 0; edit < 3; edit++) expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(doc)
  })

  it('loads version-three projects and saves undoable scene defaults alongside their authored clips', () => {
    const raw = { version: 3, characters: [character('a')], clips: [clip('walk', 'a')] }
    const doc = migrate(raw)
    expect(doc.sceneTiming).toEqual({ fps: 30, start: 0, end: 120 })
    expect(doc.clips).toEqual(raw.clips)

    const editor = new Editor(doc)
    const sceneTiming = { fps: 23.976, start: -12, end: 48 }
    editor.run(setSceneTiming(sceneTiming))
    expect(() => editor.run(setSceneTiming({ end: -13 }))).toThrow()
    expect(migrate(JSON.parse(JSON.stringify(editor.getState().doc)))).toEqual({
      ...doc,
      sceneTiming,
      shots: [{ ...doc.shots[0], start: -12, end: 48 }],
    })
    expect(editor.getState().doc.clips).toBe(doc.clips)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(doc)
    expect(editor.redo()).toBe(true)
    expect(editor.getState().doc.sceneTiming).toEqual(sceneTiming)
  })

  it('loads version-six animation with contacts and round trips independent curve edits', () => {
    const mannequin = {
      ...character('a'),
      rig: { confirmed: true, joints: { hips: 0, leftFoot: 2 } },
    }
    const source = {
      ...clip('walk', 'a'),
      tracks: [{ joint: 0, rotations: { frames: [0, 10], values: [0, 0, 0, 1, 0, 0, 1, 0] } }],
      contacts: [
        {
          id: 'plant',
          effector: 'leftFoot',
          start: 2,
          end: 5,
          anchor: { position: [0, 3, 0], rotation: [0, 0, 0, 1] },
        },
      ],
    }
    const migrated = migrate({
      ...emptyDocument(),
      version: 6,
      characters: [mannequin],
      clips: [source],
    })
    expect(migrated.version).toBe(DOCUMENT_VERSION)
    expect(migrated.clips).toEqual([
      { ...source, contacts: [{ ...source.contacts[0], effector: 'leg.L/ik' }] },
    ])

    const editor = new Editor(migrated)
    editor.run(
      setAxisCurves('walk', 0, 'rotations', [
        [],
        [],
        [
          { frame: 2, value: 350, interpolation: 'bezier' },
          { frame: 9, value: 450, interpolation: 'linear' },
        ],
      ]),
    )
    const authored = editor.getState().doc
    expect(authored.clips[0]?.contacts).toEqual(migrated.clips[0]?.contacts)
    expect(migrate(JSON.parse(JSON.stringify(authored)))).toEqual(authored)
    expect(() => editor.run(setClipTiming('walk', { end: 8 }))).toThrow('include all keys')
    editor.run(setRotationKey('walk', 0, 9, [0, 0, Math.SQRT1_2, Math.SQRT1_2]))
    expect(editor.getState().doc.clips[0]?.tracks[0]?.rotations?.curves?.[2][1]?.value).toBeCloseTo(
      450,
    )
    editor.run(deleteRotationKeys('walk', [0], 9, 9))
    expect(
      editor.getState().doc.clips[0]?.tracks[0]?.rotations?.curves?.[2].map(({ frame }) => frame),
    ).toEqual([2])
    editor.undo()
    editor.undo()
    editor.undo()
    expect(editor.getState().doc).toEqual(migrated)
    editor.redo()
    expect(editor.getState().doc).toEqual(authored)
  })

  it('loads a version-two FK clip and round trips its new undoable IK keys', () => {
    const characterId = 'a'
    const raw = {
      version: 2,
      characters: [character(characterId)],
      clips: [
        {
          ...clip('walk', characterId),
          tracks: [{ joint: 2, translations: { frames: [4], values: [0, 2, 0] } }],
        },
      ],
    }
    const doc = migrate(raw)
    expect(doc.clips).toEqual(raw.clips)
    const editor = new Editor(doc)
    editor.run(setLimbTargetKey('walk', 2, 4, [1, 2, 3]))
    const keyed = migrate(JSON.parse(JSON.stringify(editor.getState().doc)))
    expect(keyed.clips[0]?.limb).toEqual({ tip: 2, targets: { frames: [4], values: [1, 2, 3] } })
    editor.run(deleteClipKeys('walk', [], 4, 4, { limb: true }))
    expect(editor.getState().doc).toEqual(doc)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(keyed)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(doc)
  })

  it('loads shared version-one key times and preserves translation through rotation edits and undo', () => {
    const frames = [0, 10]
    const values = [0, 0, 0, 10, 0, 0]
    const raw = {
      version: 1,
      characters: [character('a')],
      clips: [
        {
          ...clip('walk', 'a'),
          tracks: [{ joint: 0, frames, translations: values, rotations: [0, 0, 0, 1, 0, 0, 1, 0] }],
        },
      ],
    }
    const doc = migrate(JSON.parse(JSON.stringify(raw)))
    expect(doc.clips[0]?.tracks[0]?.rotations?.frames).toEqual(frames)
    const editor = new Editor(doc)
    editor.run(setRotationKey('walk', 0, 5, [0, Math.SQRT1_2, 0, Math.SQRT1_2]))
    expect(editor.getState().doc.clips[0]?.tracks[0]?.rotations?.frames).toEqual([0, 5, 10])
    editor.run(deleteRotationKeys('walk', [0], 0, 10))
    expect(editor.getState().doc.clips[0]?.tracks).toEqual([
      { joint: 0, translations: { frames, values } },
    ])
    expect(editor.undo()).toBe(true)
    expect(editor.undo()).toBe(true)
    expect(editor.getState().doc).toEqual(doc)
  })
})

describe('history', () => {
  it('lists every step and jumps back and forward through them', () => {
    const editor = new Editor()
    editor.run(setSceneTiming({ fps: 24 }))
    editor.run(setSceneTiming({ end: 40 }))
    editor.run(setSceneTiming({ start: 2 }))
    expect(editor.getState().history).toEqual({
      steps: ['Set scene timing', 'Set scene timing', 'Set scene timing'],
      current: 3,
    })
    editor.jump(1)
    expect(editor.getState().doc.sceneTiming).toMatchObject({ fps: 24, start: 0 })
    expect(editor.getState().doc.sceneTiming.end).not.toBe(40)
    expect(editor.getState().history.current).toBe(1)
    editor.jump(3)
    expect(editor.getState().doc.sceneTiming).toMatchObject({ fps: 24, start: 2, end: 40 })
    editor.jump(0)
    editor.run(setSceneTiming({ fps: 60 }))
    expect(editor.getState().history).toEqual({ steps: ['Set scene timing'], current: 1 })
  })
})

it('preserves a v10 editing pass and routes new transform keys into the chosen layer', () => {
  const editing = { joint: 0, scales: { frames: [0], values: [1, 2, 1] } }
  const stored = {
    id: 'lift',
    name: 'Lift',
    muted: false,
    tracks: [{ joint: 0, translations: { frames: [0], values: [1, 2, 3] } }],
  }
  const c = { ...clip('c', 'a'), tracks: [editing], layers: [stored] }
  const doc = migrate({ ...emptyDocument(), version: 10, characters: [character('a')], clips: [c] })
  const editor = new Editor()
  editor.load(doc)
  expect(doc.clips[0]!.layers?.map((l) => l.tracks)).toEqual([stored.tracks, [editing]])
  expect(doc.clips[0]!.tracks).toEqual([])
  editor.run(
    setTransformKeys(
      'c',
      1,
      [{ joint: 0, key: { channel: 'translations', value: [4, 5, 6] } }],
      [],
      undefined,
      'lift',
    ),
  )
  const updated = editor.getState().doc.clips[0]!
  expect(updated.layers![0]!.tracks[0]!.translations?.frames).toEqual([0, 1])
  expect(updated.layers![1]!.tracks).toEqual([editing])
  expect(updated.tracks).toEqual([])
  editor.undo()
  expect(editor.getState().doc).toEqual(doc)
})

it('opens old object animations as named, independently mutable timeline layers', () => {
  const first = clip('idle', 'a')
  const second = {
    ...clip('stretch', 'a'),
    tracks: [{ joint: 0, scales: { frames: [2], values: [2, 1, 1] } }],
  }
  const doc = migrate({
    ...emptyDocument(),
    version: 11,
    characters: [character('a')],
    clips: [first, second],
  })
  expect(doc.clips).toHaveLength(1)
  expect(doc.clips[0]?.layers?.map((l) => [l.name, l.muted, l.tracks])).toEqual([
    [first.name, false, first.tracks],
    [second.name, true, second.tracks],
  ])
  const editor = new Editor(doc)
  editor.run(toggleTransformLayer(first.id, second.id))
  expect(editor.getState().doc.clips[0]?.layers?.[1]?.muted).toBe(false)
  expect(migrate(JSON.parse(JSON.stringify(editor.getState().doc)))).toEqual(editor.getState().doc)
})

describe('retimeSpan', () => {
  it('squashes the whole span into the new window, keeping its proportions', () => {
    expect([...retimeSpan([0, 10, 20, 40], 'end', 20)!.values()]).toEqual([0, 5, 10, 20])
    expect([...retimeSpan([0, 10, 20, 40], 'start', 20)!.values()]).toEqual([20, 25, 30, 40])
    expect([...retimeSpan([0, 10, 20], 'end', 40)!.values()]).toEqual([0, 20, 40])
  })

  it('keeps keys apart when rounding would merge them, and refuses a span too short', () => {
    expect([...retimeSpan([0, 1, 2, 10], 'end', 5)!.values()]).toEqual([0, 1, 2, 5])
    expect([...retimeSpan([0, 8, 9, 10], 'end', 3)!.values()]).toEqual([0, 1, 2, 3])
    expect(retimeSpan([0, 8, 9, 10], 'end', 2)).toBeUndefined()
  })
})

describe('cameras', () => {
  it('are built-in objects that look down -Z', () => {
    expect(primitiveShape('primitive:camera')).toBe('camera')
    expect(isCamera({ source: { uri: 'primitive:camera' } })).toBe(true)
    expect(isCamera({ source: { uri: 'primitive:cube' } })).toBe(false)
  })

  it('keep a move without keys as their rest, and undo it', () => {
    const editor = new Editor()
    editor.run(addCharacter(character('cam', 1)))
    const before = editor.getState().doc
    const rest = {
      translation: [1, 2, 3] as [number, number, number],
      rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as [number, number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    }
    editor.run(setJointRest('cam', 0, rest, 'Move camera'))
    expect(editor.getState().doc.characters[0]?.skeleton.joints[0]?.rest).toEqual(rest)
    editor.undo()
    expect(editor.getState().doc).toEqual(before)
    expect(() => editor.run(setJointRest('cam', 4, rest))).toThrow()
    expect(() =>
      editor.run(setJointRest('cam', 0, { ...rest, translation: [Number.NaN, 0, 0] })),
    ).toThrow()
  })
})
