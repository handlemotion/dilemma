import {
  buildRig,
  emptyDocument,
  sceneClip,
  sceneShot,
  type Character,
  type Clip,
  type CurveKey,
  type DilemmaDocument,
  type EditorState,
  type Quat,
  type Vec3,
} from '@dilemma/core'
import { createPrimitive, parseGltf, primitiveAssets } from '@dilemma/io'
import {
  compileClip,
  compileSkeleton,
  createPose,
  placeOnParent,
  solvePose,
  WORLD_STRIDE,
  type Pose,
} from '@dilemma/solve'
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const exported: { bytes: ArrayBuffer; name: string }[] = []
vi.stubGlobal('window', {
  dilemma: {
    platform: 'darwin',
    setDirty: () => {},
    discardRecovery: () => {},
    exportGlb: async (bytes: ArrayBuffer, name: string) => {
      exported.push({ bytes, name })
      return `/tmp/${name}.glb`
    },
  },
  devicePixelRatio: 1,
})
afterAll(() => {
  vi.unstubAllGlobals()
})

// The app modules read the desktop bridge when they load, so they come in after the stub.
const { exportAnimation } = await import('./actions.ts')
const { editor } = await import('./editor.ts')
const { parentToJoint, unparent } = await import('./parent-tools.ts')
const { useUi } = await import('./ui-store.ts')

// A film rate glTF can't state: the export has to carry it for the frames to read back.
const FPS = 23.976
const END = 48
const turn = (axis: Vec3, degrees: number): Quat => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(...axis), (degrees * Math.PI) / 180)
  return [q.x, q.y, q.z, q.w]
}

/**
 * A humanoid authored in centimeters under a turned armature at 0.01 scale, as many DCC exports
 * are. The arms hang off non-joint socket nodes, so the export has to take nodes between joints
 * out of each joint's local transform.
 */
async function heroGlb(): Promise<ArrayBuffer> {
  const scene = new Group()
  const armature = new Group()
  armature.name = 'Armature'
  armature.quaternion.fromArray(turn([0, 1, 0], 30))
  armature.scale.setScalar(0.01)
  scene.add(armature)
  const bones: Bone[] = []
  const bone = (name: string, parent: Object3D, translation: Vec3, rotation?: Quat) => {
    const node = new Bone()
    node.name = name
    node.position.fromArray(translation)
    if (rotation) node.quaternion.fromArray(rotation)
    parent.add(node)
    bones.push(node)
    return node
  }
  const hips = bone('Hips', armature, [0, 100, 0])
  const chest = bone('Chest', bone('Spine', hips, [0, 12, 0]), [0, 25, 0])
  bone('Head', bone('Neck', chest, [0, 20, 0]), [0, 10, 0], turn([0, 1, 0], 90))
  for (const [side, x] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const socket = new Group()
    socket.name = `Socket_${side}`
    socket.position.set(4 * x, 15, 0)
    socket.quaternion.fromArray(turn([0, 0, 1], 20 * x))
    chest.add(socket)
    const shoulder = bone(`Shoulder_${side}`, socket, [0, 0, 0])
    const upper = bone(`UpperArm_${side}`, shoulder, [12 * x, 0, 0])
    bone(`Hand_${side}`, bone(`LowerArm_${side}`, upper, [27 * x, -8, 7]), [23 * x, -7, -7])
    const thigh = bone(`UpperLeg_${side}`, hips, [10 * x, -5, 0])
    bone(`Foot_${side}`, bone(`LowerLeg_${side}`, thigh, [0, -45, 3]), [0, -43, -5])
  }
  scene.updateMatrixWorld(true)
  // One vertex on each joint, enough for a skin.
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      bones.flatMap((node) => node.getWorldPosition(new Vector3()).toArray()),
      3,
    ),
  )
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute(
      bones.flatMap((_, i) => [i, 0, 0, 0]),
      4,
    ),
  )
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      bones.flatMap(() => [1, 0, 0, 0]),
      4,
    ),
  )
  geometry.setIndex(bones.flatMap((_, i) => (i ? [i, Math.max(0, i - 1), 0] : [])))
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial())
  mesh.name = 'Body'
  scene.add(mesh)
  mesh.bind(new Skeleton(bones))
  const bytes = await new GLTFExporter().parseAsync(scene, { binary: true })
  if (!(bytes instanceof ArrayBuffer)) throw new Error('Expected a GLB.')
  return bytes
}

const curve = (...keys: [frame: number, value: number][]): CurveKey[] =>
  keys.map(([frame, value]) => ({ frame, value, interpolation: 'bezier' }))

/** Where a joint sits in the world at rest. */
function restPosition(character: Character, joint: number): Vec3 {
  const skeleton = compileSkeleton(character.skeleton, character.rig)
  const pose = createPose(skeleton)
  solvePose(skeleton, null, 0, pose)
  const o = joint * WORLD_STRIDE + 12
  return [pose.world[o]!, pose.world[o + 1]!, pose.world[o + 2]!]
}

/** A target that wanders from rest along every axis, eased by curve keys. */
function wander([x, y, z]: Vec3, reach: number): { curves: [CurveKey[], CurveKey[], CurveKey[]] } {
  return {
    curves: [
      curve([0, x], [16, x + reach], [40, x - reach / 2]),
      curve([0, y], [24, y + reach], [48, y]),
      curve([0, z], [12, z - reach], [36, z + reach]),
    ],
  }
}

let state: () => EditorState
let hero: Character
let crate: Character
let camera: Character

beforeAll(async () => {
  const imported = await parseGltf(await heroGlb(), 'hero.glb', '', { id: 'hero', name: 'Hero' })
  const skeleton = imported.character.skeleton
  const at = (name: string) => skeleton.joints.findIndex((joint) => joint.name === name)
  hero = {
    ...imported.character,
    rig: buildRig(skeleton, {
      'spine/hips': at('Hips'),
      'spine/chest': at('Chest'),
      'neck/head': at('Head'),
      'arm.L/ik': at('Hand_L'),
      'arm.R/ik': at('Hand_R'),
      'leg.L/ik': at('Foot_L'),
      'leg.R/ik': at('Foot_R'),
    }),
  }
  crate = { ...createPrimitive('cube', 'Crate'), id: 'crate' }
  crate.skeleton.joints[0]!.rest.translation = [0.45, 1.1, 0.35]
  camera = { ...createPrimitive('camera', 'Shot camera'), id: 'camera' }

  const [footL, footR] = [at('Foot_L'), at('Foot_R')].map((joint) => restPosition(hero, joint))
  const heroClip: Clip = {
    id: 'hero-take',
    name: 'Hero take',
    characterId: hero.id,
    fps: FPS,
    start: 0,
    end: END,
    tracks: [],
    layers: [
      {
        id: 'base',
        name: 'Object transforms',
        base: true,
        muted: false,
        tracks: [
          {
            joint: at('Spine'),
            rotations: {
              frames: [0, 24, 48],
              values: [...turn([1, 0, 0], 0), ...turn([1, 0, 0], 12), ...turn([0, 1, 0], -8)],
            },
          },
        ],
      },
      {
        id: 'sway',
        name: 'Sway',
        muted: false,
        mode: 'additive',
        weight: 0.5,
        tracks: [
          {
            joint: at('Chest'),
            rotations: {
              curves: [curve([0, 0], [30, 25]), [], curve([0, 0], [20, -30], [48, 10])],
            },
          },
          { joint: at('Neck'), translations: { curves: [[], curve([0, 0], [24, 3]), []] } },
        ],
      },
    ],
    controls: {
      'spine/hips': {
        curves: [curve([0, 0], [24, 0.08], [48, 0]), curve([0, 1], [12, 0.94], [36, 1.02]), []],
      },
      'arm.L/ik': wander(restPosition(hero, at('Hand_L')), 0.15),
      'arm.R/ik': wander(restPosition(hero, at('Hand_R')), 0.12),
      'leg.L/ik': wander(footL!, 0.06),
      'leg.R/ik': wander(footR!, 0.05),
      'neck/look': {
        curves: [curve([0, 1.5], [48, -1.2]), curve([0, 1.6]), curve([0, 2], [24, 1.4])],
      },
    },
    lookWeight: [
      { frame: 0, value: 0, interpolation: 'bezier' },
      { frame: 18, value: 0.9, interpolation: 'linear' },
      { frame: 48, value: 0.35, interpolation: 'linear' },
    ],
    contacts: [
      {
        id: 'plant-l',
        effector: 'leg.L/ik',
        start: 6,
        end: 16,
        anchor: { position: [footL![0] + 0.03, footL![1], footL![2]], rotation: [0, 0, 0, 1] },
        blendIn: 3,
        blendOut: 9,
      },
      {
        id: 'plant-r',
        effector: 'leg.R/ik',
        start: 26,
        end: 40,
        anchor: { position: footR!, rotation: turn([0, 1, 0], 10) },
        blendIn: 0,
        blendOut: 7,
      },
    ],
  }
  const crateClip: Clip = {
    id: 'crate-take',
    name: 'Crate take',
    characterId: crate.id,
    fps: FPS,
    start: 0,
    end: END,
    // Its own key after the drop takes it back from where it was let go.
    tracks: [
      {
        joint: 0,
        translations: { frames: [0, 44], values: [0.45, 1.1, 0.35, -0.3, 0.2, 0.9] },
        rotations: { frames: [0, 44], values: [0, 0, 0, 1, ...turn([0, 0, 1], 70)] },
      },
    ],
  }
  const cameraClip: Clip = {
    id: 'camera-take',
    name: 'Camera take',
    characterId: camera.id,
    fps: FPS,
    start: 0,
    end: END,
    tracks: [
      {
        joint: 0,
        translations: {
          curves: [curve([0, 0], [48, 2.5]), curve([0, 1.5], [24, 1.9]), curve([0, 6], [48, 4])],
        },
        rotations: { frames: [0, 48], values: [...turn([0, 1, 0], 0), ...turn([0, 1, 0], 25)] },
      },
    ],
  }
  const timing = { fps: FPS, start: 0, end: END }
  const doc: DilemmaDocument = {
    ...emptyDocument(),
    sceneTiming: timing,
    shots: [sceneShot(timing)],
    characters: [hero, crate, camera],
    clips: [heroClip, crateClip, cameraClip],
  }
  editor.load(doc)
  useUi.getState().setAssets(
    new Map([
      [hero.id, imported.assets],
      [crate.id, primitiveAssets(crate)],
      [camera.id, primitiveAssets(camera)],
    ]),
  )

  // Carried by the left hand from 10, handed to the right at 22, dropped at 34: the app's tools.
  editor.setPlayhead({ clipId: crateClip.id, frame: 10 })
  editor.select([
    { characterId: crate.id, joint: 0 },
    { characterId: hero.id, joint: at('Hand_L') },
  ])
  parentToJoint()
  editor.setPlayhead({ frame: 22 })
  editor.select([
    { characterId: crate.id, joint: 0 },
    { characterId: hero.id, joint: at('Hand_R') },
  ])
  parentToJoint()
  editor.setPlayhead({ frame: 34 })
  editor.select([{ characterId: crate.id, joint: 0 }])
  unparent()
  state = () => editor.getState()
})

/**
 * Every object at `frame` as the viewport draws it (Viewport.solveFrame): objects that ride on
 * nothing first, then props on the poses just solved, and a dropped prop on its carrier solved
 * at the frame it let go.
 */
function viewportFrame(frame: number): Map<string, Pose> {
  const { doc } = state()
  const entries = doc.characters.map((character) => {
    const skeleton = compileSkeleton(character.skeleton, character.rig)
    const clip = sceneClip(state(), character.id)
    return {
      id: character.id,
      skeleton,
      clip: clip ? compileClip(clip, skeleton.count) : null,
      pose: createPose(skeleton),
    }
  })
  const poses = new Map<string, Pose>()
  const parentPose = (id: string, at: number) => {
    const entry = entries.find((e) => e.id === id)
    if (!entry) return null
    if (at === frame) return entry.pose
    const pose = createPose(entry.skeleton)
    solvePose(entry.skeleton, entry.clip, at, pose)
    return pose
  }
  for (const riders of [false, true]) {
    for (const entry of entries) {
      if (Boolean(entry.clip?.parents) !== riders) continue
      solvePose(entry.skeleton, entry.clip, frame, entry.pose)
      if (riders) placeOnParent(entry.skeleton, entry.clip, frame, entry.pose, parentPose)
      poses.set(entry.id, entry.pose)
    }
  }
  return poses
}

/** Each joint's name and parent, to match skeletons up. */
const names = ({ joints }: { joints: { name: string; parent: number }[] }) =>
  joints.map((joint) => [joint.name, joint.parent])

/** Every node under `root` by name. */
function collect(root: Object3D): [string, Object3D][] {
  const out: [string, Object3D][] = []
  root.traverse((node) => {
    if (node.name) out.push([node.name, node])
  })
  return out
}

/** Grows `worst` by how far the world matrix at `a[i]` is from the one at `b[j]`. */
function compare(
  worst: { position: number; axes: number },
  a: ArrayLike<number>,
  i: number,
  b: ArrayLike<number>,
  j: number,
) {
  worst.position = Math.max(
    worst.position,
    Math.hypot(a[i + 12]! - b[j + 12]!, a[i + 13]! - b[j + 13]!, a[i + 14]! - b[j + 14]!),
  )
  for (const c of [0, 4, 8]) {
    const length = Math.hypot(b[j + c]!, b[j + c + 1]!, b[j + c + 2]!)
    const off = Math.hypot(
      a[i + c]! - b[j + c]!,
      a[i + c + 1]! - b[j + c + 1]!,
      a[i + c + 2]! - b[j + c + 2]!,
    )
    worst.axes = Math.max(worst.axes, off / length)
  }
}

/** The JSON chunk of a GLB and a reader for its float accessors. */
function readGlb(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  expect(view.getUint32(0, true)).toBe(0x46546c67)
  const jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)))
  const binStart = 20 + jsonLength + 8
  const floats = (accessor: number): Float32Array => {
    const { bufferView, byteOffset = 0, count, type, componentType } = json.accessors[accessor]
    expect(componentType).toBe(5126)
    const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type as string]!
    const bv = json.bufferViews[bufferView]
    return new Float32Array(
      bytes.slice(
        binStart + (bv.byteOffset ?? 0) + byteOffset,
        binStart + (bv.byteOffset ?? 0) + byteOffset + count * width * 4,
      ),
    )
  }
  return { json, floats }
}

const SAMPLES = END + 1

it('makes a scene that carries, hands off and drops the crate', () => {
  const crateClip = sceneClip(state(), crate.id)!
  expect(crateClip.parents?.map(({ start, end, joint }) => [start, end, joint])).toEqual([
    [10, 21, hero.skeleton.joints.findIndex(({ name }) => name === 'Hand_L')],
    [22, 34, hero.skeleton.joints.findIndex(({ name }) => name === 'Hand_R')],
  ])
})

it.each(['hero', 'crate', 'camera'])(
  'exports %s as the viewport draws it on every frame, keyed on whole frames',
  async (id) => {
    const clip = sceneClip(state(), id)!
    exported.length = 0
    editor.setPlayhead({ clipId: clip.id, frame: 0 })
    await exportAnimation('glb')
    expect(useUi.getState().error).toBeNull()
    expect(exported).toHaveLength(1)
    const { bytes, name } = exported[0]!
    expect(name).toBe(clip.name)

    // Raw file: one sample per frame, each at the float32 nearest its frame's time.
    const { json, floats } = readGlb(bytes)
    expect(json.animations).toHaveLength(1)
    for (const sampler of json.animations[0].samplers) {
      const times = floats(sampler.input)
      expect(times).toHaveLength(SAMPLES)
      expect(sampler.interpolation).toBe('LINEAR')
      times.forEach((time, frame) => expect(time).toBe(Math.fround(frame / FPS)))
    }

    // Read back with the app's own importer.
    const back = await parseGltf(bytes, `${clip.name}.glb`)
    const character = state().doc.characters.find((c) => c.id === id)!
    expect(names(back.character.skeleton)).toEqual(names(character.skeleton))
    expect(back.clips).toHaveLength(1)
    const backClip = back.clips[0]!
    expect([backClip.fps, backClip.start, backClip.end]).toEqual([FPS, 0, END])
    for (const track of backClip.tracks)
      for (const channel of [track.translations, track.rotations, track.scales])
        if (channel?.frames)
          expect(channel.frames).toEqual(Array.from({ length: SAMPLES }, (_, f) => f))

    // The file as written: every exported node posed straight from its keys on each frame.
    const nodes = new Map(collect(back.assets.root))
    const channels = json.animations[0].channels.map(
      (channel: { sampler: number; target: { node: number; path: string } }) => {
        const node = nodes.get(json.nodes[channel.target.node].name)
        if (!node) throw new Error(`No node for channel on ${channel.target.node}.`)
        return {
          node,
          path: channel.target.path,
          values: floats(json.animations[0].samplers[channel.sampler].output),
        }
      },
    )
    // And the clip the importer bakes from the file, solved the way the app plays it.
    const skeleton = compileSkeleton(back.character.skeleton)
    const compiled = compileClip(backClip, skeleton.count)
    const pose = createPose(skeleton)
    const file = { position: 0, axes: 0 }
    const imported = { position: 0, axes: 0 }
    for (let frame = 0; frame <= END; frame++) {
      const expected = viewportFrame(frame).get(id)!.world
      for (const { node, path, values } of channels) {
        if (path === 'translation') node.position.fromArray(values, frame * 3)
        else if (path === 'rotation') node.quaternion.fromArray(values, frame * 4)
        else node.scale.fromArray(values, frame * 3)
      }
      back.assets.root.updateMatrixWorld(true)
      solvePose(skeleton, compiled, frame, pose)
      back.assets.bones.forEach((bone, joint) => {
        compare(file, bone.matrixWorld.elements, 0, expected, joint * WORLD_STRIDE)
        compare(imported, pose.world, joint * WORLD_STRIDE, expected, joint * WORLD_STRIDE)
      })
    }
    // Each key is a float32, one rounding of each value: half an ulp is 2.4e-7 m out at the
    // camera's 6 m, and about 6e-8 of a joint's axes, compounded down a chain of a few joints.
    expect(file.position).toBeLessThan(3e-7)
    expect(file.axes).toBeLessThan(3e-7)
    // The importer samples at frame / fps in float64, up to half a float32 ulp (1.2e-7 s at
    // 2 s) off the stored key time, so it takes up to 2.9e-6 of the step to the next frame.
    // The largest step is the crate's 0.72 m jump from its drop to its own key, about 2.1e-6 m.
    expect(imported.position).toBeLessThan(2.5e-6)
    expect(imported.axes).toBeLessThan(2.5e-6)
  },
)
