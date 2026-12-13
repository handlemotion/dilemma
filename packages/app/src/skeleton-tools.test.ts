import {
  emptyDocument,
  isAuthoredSkeleton,
  rigProblem,
  skeletonProblem,
  worldRest,
  type Character,
} from '@dilemma/core'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const exported: ArrayBuffer[] = []
vi.stubGlobal('window', {
  dilemma: {
    platform: 'darwin',
    setDirty: () => {},
    discardRecovery: () => {},
    exportGlb: async (bytes: ArrayBuffer) => {
      exported.push(bytes)
      return '/tmp/out.glb'
    },
  },
  devicePixelRatio: 1,
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const { exportAnimation } = await import('./actions.ts')
const { editor } = await import('./editor.ts')
const tools = await import('./skeleton-tools.ts')
const { useUi } = await import('./ui-store.ts')

const skeletonOf = (): Character => editor.getState().doc.characters[0]!
const indexOf = (name: string) => skeletonOf().skeleton.joints.findIndex((j) => j.name === name)
const select = (...names: string[]) =>
  editor.select(names.map((name) => ({ characterId: skeletonOf().id, joint: indexOf(name) })))
const selectedNames = () =>
  editor.getState().selection.joints.map(({ joint }) => skeletonOf().skeleton.joints[joint]!.name)
const position = (name: string) => worldRest(skeletonOf().skeleton)[indexOf(name)]!.translation

/** The bones the viewport and export use match the joints, one for one, in place. */
function expectAssetsMatch() {
  const character = skeletonOf()
  const assets = useUi.getState().assets.get(character.id)!
  expect(assets.bones.map(({ name }) => name)).toEqual(
    character.skeleton.joints.map(({ name }) => name),
  )
  const worlds = worldRest(character.skeleton)
  assets.bones.forEach((bone, index) => {
    const at = bone.getWorldPosition(bone.position.clone())
    expect(at.toArray().map((v) => Number(v.toFixed(5)))).toEqual(
      worlds[index]!.translation.map((v) => Number(v.toFixed(5))),
    )
  })
}

beforeEach(() => {
  editor.load(emptyDocument())
  useUi.getState().setAssets(new Map())
  useUi.getState().setError(null)
  tools.addHumanoidSkeleton()
})

describe('Add Humanoid Skeleton', () => {
  it('adds a rigged skeleton with its bones and a take, selected at the hips', () => {
    const character = skeletonOf()
    expect(character.name).toBe('Skeleton')
    expect(isAuthoredSkeleton(character)).toBe(true)
    expect(skeletonProblem(character.skeleton)).toBeUndefined()
    expect(character.rig?.confirmed).toBe(true)
    expect(rigProblem(character.skeleton, character.rig!)).toBeUndefined()
    expect(editor.getState().doc.clips.filter((c) => c.characterId === character.id)).toHaveLength(
      1,
    )
    expect(selectedNames()).toEqual(['Hips'])
    expectAssetsMatch()
    tools.addHumanoidSkeleton()
    expect(editor.getState().doc.characters[1]!.name).toBe('Skeleton 2')
  })
})

describe('joint tools', () => {
  it('need joints of a skeleton made in Dilemma', () => {
    editor.select([])
    expect(tools.skeletonEditBlocked(editor.getState())).toMatch(/Select/)
    expect(tools.addChildJoint()).toBe(false)
    select('Head')
    expect(tools.skeletonEditBlocked(editor.getState())).toBeUndefined()
  })

  it('add a joint a bone further down, and select it', () => {
    select('HeadTop_End')
    const before = skeletonOf().skeleton.joints.length
    expect(tools.addChildJoint()).toBe(true)
    expect(skeletonOf().skeleton.joints).toHaveLength(before + 1)
    expect(selectedNames()).toEqual(['Joint'])
    const [head, top, added] = [position('Head'), position('HeadTop_End'), position('Joint')]
    for (let axis = 0; axis < 3; axis++) {
      expect(added[axis]! - top[axis]!).toBeCloseTo(top[axis]! - head[axis]!, 5)
    }
    expectAssetsMatch()
  })

  it('insert a joint halfway up a bone, keeping the child in place', () => {
    const elbow = position('LeftForeArm')
    select('LeftForeArm')
    tools.insertJointAbove()
    expect(selectedNames()).toEqual(['Joint'])
    expect(position('LeftForeArm').map((v, i) => v - elbow[i]!)).toEqual(
      [0, 0, 0].map(() => expect.closeTo(0, 6)),
    )
    const joints = skeletonOf().skeleton.joints
    expect(joints[joints[indexOf('LeftForeArm')]!.parent]!.name).toBe('Joint')
    expectAssetsMatch()
  })

  it('remove joints, selecting the joint above, and undo brings everything back', () => {
    const doc = editor.getState().doc
    const hand = position('LeftHandIndex2')
    select('LeftHandIndex1')
    tools.removeSelectedJoints()
    expect(indexOf('LeftHandIndex1')).toBe(-1)
    expect(selectedNames()).toEqual(['LeftHand'])
    expect(position('LeftHandIndex2').map((v, i) => v - hand[i]!)).toEqual(
      [0, 0, 0].map(() => expect.closeTo(0, 6)),
    )
    expect(skeletonOf().rig?.components.some(({ id }) => id === 'index.L')).toBe(false)
    expectAssetsMatch()
    editor.undo()
    expect(editor.getState().doc).toEqual(doc)
    tools.syncSkeletonAssets(editor.getState().doc)
    expectAssetsMatch()
  })

  it('mirror a new branch to the other side', () => {
    select('LeftHand')
    tools.addChildJoint()
    const added = skeletonOf().skeleton.joints.length
    tools.renameSelectedJoint('LeftHandProp')
    tools.mirrorSelectedJoints()
    expect(skeletonOf().skeleton.joints).toHaveLength(added + 1)
    const left = position('LeftHandProp')
    const right = position('RightHandProp')
    expect(right[0]).toBeCloseTo(-left[0]!, 5)
    expect(right[1]).toBeCloseTo(left[1]!, 5)
    const joints = skeletonOf().skeleton.joints
    expect(joints[joints[indexOf('RightHandProp')]!.parent]!.name).toBe('RightHand')
    expectAssetsMatch()
  })

  it('rename, move and reparent, refusing a clash with a message', () => {
    select('Head')
    expect(tools.renameSelectedJoint('Neck')).toBe(false)
    expect(useUi.getState().error).toMatch(/Neck/)
    expect(tools.renameSelectedJoint('Skull')).toBe(true)
    expect(selectedNames()).toEqual(['Skull'])
    const top = position('HeadTop_End')
    tools.moveSelectedJoint([0, 1.7, 0.05])
    expect(position('Skull')).toEqual([0, 1.7, 0.05].map((v) => expect.closeTo(v, 6)))
    expect(position('HeadTop_End')).toEqual(top.map((v) => expect.closeTo(v, 6)))
    select('HeadTop_End')
    tools.reparentSelectedJoint(indexOf('Neck'))
    expect(selectedNames()).toEqual(['HeadTop_End'])
    const joints = skeletonOf().skeleton.joints
    expect(joints[joints[indexOf('HeadTop_End')]!.parent]!.name).toBe('Neck')
    expectAssetsMatch()
  })

  it('orient joints so each bone runs down Y', () => {
    select('LeftArm')
    tools.moveSelectedJoint([0.3, 1.5, 0.1])
    tools.orientSelectedJoints()
    const skeleton = skeletonOf().skeleton
    const worlds = worldRest(skeleton)
    const arm = worlds[indexOf('LeftArm')]!
    const elbow = worlds[indexOf('LeftForeArm')]!.translation
    const bone = elbow.map((v, i) => v - arm.translation[i]!)
    const length = Math.hypot(...bone)
    const [x, y, z, w] = arm.rotation
    // The joint's Y axis in the world.
    const yAxis = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)]
    yAxis.forEach((v, i) => expect(v).toBeCloseTo(bone[i]! / length, 5))
  })

  it('export the edited skeleton as bones with its animation', async () => {
    select('LeftHandIndex1')
    tools.removeSelectedJoints()
    editor.setPlayhead({ clipId: editor.getState().doc.clips[0]!.id, frame: 0 })
    exported.length = 0
    await exportAnimation('glb')
    expect(useUi.getState().error).toBeNull()
    const bytes = exported[0]!
    const view = new DataView(bytes)
    const length = view.getUint32(12, true)
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
    const names = (json.nodes as { name?: string }[]).map(({ name }) => name)
    expect(names).toContain('LeftHand')
    expect(names).not.toContain('LeftHandIndex1')
    expect(json.animations).toHaveLength(1)
  })
})
