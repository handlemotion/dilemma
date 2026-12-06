import {
  axisCurves,
  clipForLayer,
  emptyDocument,
  keyChannel,
  setTransformKeys,
  type Character,
} from '@dilemma/core'
import type { TransformPreview } from '@dilemma/view'
import { afterEach, expect, it } from 'vitest'
import { activeClip, selectJoints } from './animation.ts'
import { editor } from './editor.ts'
import { endTween, previewTween, tweenTarget } from './tween.ts'
import { useUi } from './ui-store.ts'

afterEach(() => {
  endTween()
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

const rest = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
const character: Character = {
  id: 'rig',
  name: 'Rig',
  source: { uri: 'rig.glb' },
  skeleton: {
    joints: [
      { id: 'root', name: 'Root', parent: -1, rest: structuredClone(rest) as never },
      { id: 'arm', name: 'Arm', parent: 0, rest: structuredClone(rest) as never },
    ],
  },
}

/** Root and Arm keyed at frames 0 and 10 in one layer, with the playhead at 4. */
function keyed() {
  editor.load({
    ...emptyDocument(),
    characters: [character],
    clips: [
      {
        id: 'c',
        name: 'c',
        characterId: 'rig',
        fps: 30,
        start: 0,
        end: 20,
        tracks: [],
        layers: [{ id: 'L', name: 'Animation', muted: false, tracks: [] }],
      },
    ],
  })
  for (const [joint, frame, x] of [
    [0, 0, 0],
    [0, 10, 5],
    [1, 0, 0],
    [1, 10, 2],
  ] as const)
    editor.run(
      setTransformKeys(
        'c',
        frame,
        [{ joint, key: { channel: 'translations', value: [x, x, 0] } }],
        [],
        undefined,
        'L',
      ),
    )
  editor.setPlayhead({ clipId: 'c', frame: 4 })
}

function translation(joint: number, frame: number) {
  const channel = keyChannel(clipForLayer(activeClip()!, 'L'), joint, 'translations')
  return axisCurves(channel, 'translations').map(
    (keys) => keys.find((key) => key.frame === frame)?.value,
  )
}

it('tweens the joint selected in the outliner or viewport, as one undo step per drag', () => {
  keyed()
  selectJoints([{ characterId: 'rig', joint: 1 }])
  expect(tweenTarget()?.name).toBe('Arm position')
  const before = editor.getState().history.current
  previewTween(0.25)
  previewTween(0.5)
  expect(translation(1, 4)).toEqual([1, 1, 0])
  expect(translation(0, 4)).toEqual([undefined, undefined, undefined])
  expect(editor.getState().history.current).toBe(before + 1)
  expect(editor.getState().history.steps.at(-1)).toBe('Tween Arm position at frame 4')
  // The key now at the playhead reports its in-between for the slider.
  expect(tweenTarget()?.bias).toBe(0.5)

  endTween()
  previewTween(1)
  expect(translation(1, 4)).toEqual([2, 2, 0])
  expect(editor.getState().history.current).toBe(before + 2)
  editor.undo()
  expect(translation(1, 4)).toEqual([1, 1, 0])
})

it('tweens only the property picked in the timeline', () => {
  keyed()
  selectJoints([{ characterId: 'rig', joint: 0 }])
  const rowId = `axis:${JSON.stringify(['L', 0, 'translations', 1])}` as const
  useUi.getState().setActiveTimelineRow({ clipId: 'c', rowId })
  expect(tweenTarget()).toMatchObject({ source: 'timeline', name: 'Root position Y' })
  previewTween(0.5)
  expect(translation(0, 4)).toEqual([undefined, 2.5, undefined])

  // Selecting another joint in the viewport takes over from the stale row.
  endTween()
  selectJoints([{ characterId: 'rig', joint: 1 }])
  expect(tweenTarget()).toMatchObject({ source: 'selection', name: 'Arm position' })
})

it("follows a key picked on another joint's row, which leaves the selection alone", () => {
  keyed()
  selectJoints([{ characterId: 'rig', joint: 1 }])
  const rowId = `axis:${JSON.stringify(['L', 0, 'translations', 0])}` as const
  useUi.getState().setActiveTimelineRow({ clipId: 'c', rowId })
  expect(tweenTarget()).toMatchObject({ source: 'timeline', name: 'Root position X' })
})

it('keeps staged edits on channels the tween does not key', () => {
  keyed()
  const arm = { characterId: 'rig', joint: 1 }
  selectJoints([arm])
  const scale: TransformPreview = { joint: arm, key: { channel: 'scales', value: [2, 2, 2] } }
  const move: TransformPreview = { joint: arm, key: { channel: 'translations', value: [9, 9, 9] } }
  useUi.getState().setUnkeyedTransforms([scale, move])
  previewTween(0.25)
  previewTween(0.5)
  expect(useUi.getState().unkeyedTransforms).toEqual([scale])
})

it('needs a key on both sides of the playhead', () => {
  keyed()
  selectJoints([{ characterId: 'rig', joint: 1 }])
  editor.setPlayhead({ frame: 10 })
  expect(tweenTarget()).toBeUndefined()
  expect(previewTween(0.5)).toBe(false)
  selectJoints([])
  editor.setPlayhead({ frame: 4 })
  expect(tweenTarget()).toBeUndefined()
})
