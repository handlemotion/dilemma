import type { CompiledCollision } from './collide.ts'
import type { PosePreview } from './pose.ts'
import {
  CURVE_STRIDE,
  LOCAL_STRIDE,
  WORLD_STRIDE,
  type CompiledChannel,
  type CompiledClip,
  type CompiledSkeleton,
  type CompiledTrack,
  type Pose,
} from './skeleton.ts'
import type { RangeRequest, RangeScene } from './range.ts'
import type { Arena, SolveExports } from './wasm.ts'

/** Slots of the workspace's scalar block, see `pose.rs`. */
const MISC = {
  tip: 0,
  applied: 1,
  target: 2,
  fk: 5,
  look: 13,
  authored: 14,
  lookTarget: 18,
  forward: 21,
}

/**
 * What `solveScene` resolved in JS before the call: the parent joint's world matrix then the
 * span's offset (23 slots) or null, the collisions, and a block per collision (`COLLIDER_WORDS`
 * slots: present, shape, the target's world matrix).
 */
export interface SceneInput {
  ride: Float64Array | null
  collisions: readonly CompiledCollision[]
  colliders: Float64Array
}

interface Work {
  skeleton: CompiledSkeleton
  ws: Float64Array
  /** Where each output array starts in the workspace, in slots. */
  at: Record<
    | 'local'
    | 'world'
    | 'authored'
    | 'controlLocal'
    | 'targets'
    | 'targetWeights'
    | 'pinTransforms'
    | 'pinWeights'
    | 'controlPositions'
    | 'pinned'
    | 'misc',
    number
  >
}

/**
 * `solvePose` through the wasm module. A skeleton and a clip are copied into wasm memory once,
 * as descriptors of f64 words (a pointer is a byte offset, 0 is none); each pose gets a
 * workspace that holds the result, which is copied back into the `Pose` after the call.
 */
export class PoseBridge {
  private skeletons = new WeakMap<CompiledSkeleton, number>()
  private clips = new WeakMap<CompiledClip, number>()
  private collisions = new WeakMap<readonly CompiledCollision[], number>()
  private works = new WeakMap<Pose, Work>()
  private ranges = new WeakMap<CompiledSkeleton, Float64Array>()
  private epoch: number
  private readonly arena: Arena
  private readonly exports: SolveExports

  constructor(arena: Arena, exports: SolveExports) {
    this.arena = arena
    this.exports = exports
    this.epoch = arena.epoch
  }

  private words(list: number[]): number {
    return this.arena.copy(Float64Array.from(list)).byteOffset
  }

  private channel(channel: CompiledChannel | null): number {
    if (!channel) return 0
    const { arena } = this
    if (channel.curves) {
      const [x, y, z] = channel.curves.map((curve) => arena.copy(curve))
      return this.words([
        2,
        0,
        0,
        0,
        x!.byteOffset,
        x!.length,
        y!.byteOffset,
        y!.length,
        z!.byteOffset,
        z!.length,
      ])
    }
    const frames = arena.copy(channel.frames)
    const values = arena.copy(channel.values)
    return this.words([
      1,
      frames.length,
      frames.byteOffset,
      values.byteOffset,
      values.length,
      0,
      0,
      0,
      0,
      0,
    ])
  }

  private tracks(tracks: CompiledTrack[]): number {
    return this.words(
      tracks.map((t) =>
        this.words([
          t.joint,
          this.channel(t.translations),
          this.channel(t.rotations),
          this.channel(t.scales),
        ]),
      ),
    )
  }

  private skeleton(s: CompiledSkeleton): number {
    let ptr = this.skeletons.get(s)
    if (ptr === undefined) {
      const { arena } = this
      const at = (a: Int32Array | Uint8Array | Float64Array) => arena.copy(a).byteOffset
      ptr = this.words([
        s.count,
        at(s.parents),
        at(s.rest),
        s.controls.length,
        at(s.controls),
        at(s.kinds),
        s.hips,
        s.chest,
        s.head,
        s.look,
        s.limbTips.length,
        at(s.limbTips),
        at(s.limbTargets),
        at(s.limbBends),
        s.bodyJoints.length,
        at(s.bodyJoints),
        at(s.lookForward),
        at(s.probeJoints),
        s.probeJoints.length,
        at(s.probeStarts),
      ])
      this.skeletons.set(s, ptr)
    }
    return ptr
  }

  private clip(c: CompiledClip): number {
    let ptr = this.clips.get(c)
    if (ptr === undefined) {
      const { arena } = this
      const layers = this.words(
        c.layers.map((layer) =>
          this.words([
            Number(layer.additive),
            layer.weight,
            layer.tracks.length,
            this.tracks(layer.tracks),
          ]),
        ),
      )
      const pins = this.words(c.pins.map((pin) => (pin ? arena.copy(pin).byteOffset : 0)))
      const contacts = this.words(
        c.contacts.flatMap((data) => [arena.copy(data).byteOffset, data.length]),
      )
      const look = arena.copy(c.lookWeight ?? new Float64Array(0))
      ptr = this.words([
        c.layers.length,
        layers,
        c.tracks.length,
        this.tracks(c.tracks),
        c.limb ? c.limb.tip : -1,
        c.limb ? this.channel(c.limb.targets) : 0,
        this.words(c.controls.map((control) => this.channel(control))),
        c.controls.length,
        pins,
        contacts,
        c.pins.length,
        look.byteOffset,
        look.length,
      ])
      this.clips.set(c, ptr)
    }
    return ptr
  }

  /** A count, then a descriptor per collision, see `Collision::read` in collide.rs. */
  private collisionList(list: readonly CompiledCollision[]): number {
    let ptr = this.collisions.get(list)
    if (ptr === undefined) {
      const { arena } = this
      const at = (a: Int32Array | Uint8Array | Float64Array) => arena.copy(a).byteOffset
      ptr = this.words([
        list.length,
        ...list.map((c) =>
          this.words([
            Number(c.target !== null),
            c.height,
            Number(c.wrap),
            c.thickness,
            c.weight ? at(c.weight) : 0,
            c.weight ? c.weight.length / CURVE_STRIDE : 0,
            Number(c.whole),
            c.shape,
            at(c.limbs),
            c.limbs.length,
            at(c.limbClearances),
            at(c.limbJoints),
            at(c.limbStarts),
            at(c.hinges),
            c.hinges.length,
            at(c.ends),
            at(c.curls),
            at(c.axes),
            at(c.clearances),
            at(c.hingeJoints),
            at(c.hingeStarts),
          ]),
        ),
      ])
      this.collisions.set(list, ptr)
    }
    return ptr
  }

  private preview(preview: PosePreview, controls: number): number {
    const { arena } = this
    const target = arena.copy(
      preview.ik ? Float64Array.from(preview.ik.target) : new Float64Array(3),
    )
    const edits = Array.from({ length: controls }, (_, i) => {
      const edit = preview.controls[i]
      return edit ? arena.copy(edit).byteOffset : 0
    })
    return this.words([
      arena.copy(preview.local).byteOffset,
      Number(!!preview.ik),
      preview.ik ? preview.ik.tip : -1,
      target.byteOffset,
      this.words(edits),
      controls,
    ])
  }

  private work(skeleton: CompiledSkeleton, pose: Pose, desc: number): Work {
    let work = this.works.get(pose)
    if (work?.skeleton !== skeleton) {
      const ws = this.arena.f64(this.exports.workspace_len_of(desc))
      ws.fill(0)
      const c = skeleton.count
      const l = skeleton.limbTips.length
      const k = skeleton.controls.length
      const at = {} as Work['at']
      let next = 0
      for (const [name, size] of [
        ['local', c * LOCAL_STRIDE],
        ['world', c * WORLD_STRIDE],
        ['authored', c * LOCAL_STRIDE],
        ['controlLocal', c * LOCAL_STRIDE],
        ['targets', l * 3],
        ['targetWeights', l],
        ['pinTransforms', l * 7],
        ['pinWeights', l],
        ['controlPositions', k * 3],
        ['pinned', k],
        ['misc', 24],
      ] as const) {
        at[name] = next
        next += size
      }
      work = { skeleton, ws, at }
      this.works.set(pose, work)
    }
    return work
  }

  /** Drop every address after the arena started over. */
  private fresh(): void {
    if (this.arena.epoch === this.epoch) return
    this.epoch = this.arena.epoch
    this.skeletons = new WeakMap()
    this.clips = new WeakMap()
    this.collisions = new WeakMap()
    this.works = new WeakMap()
    this.ranges = new WeakMap()
  }

  range(
    { skeleton, clip, frames, joints, matrices, collisions = [] }: RangeRequest,
    scene?: RangeScene,
  ): Float64Array {
    this.fresh()
    const { arena } = this
    const desc = this.skeleton(skeleton)
    let ws = this.ranges.get(skeleton)
    if (!ws) {
      ws = arena.f64(this.exports.workspace_len_of(desc))
      ws.fill(0)
      this.ranges.set(skeleton, ws)
    }
    const clipPtr = clip ? this.clip(clip) : 0
    const list = collisions.length ? this.collisionList(collisions) : 0
    const mark = arena.mark()
    const at = (a: Float64Array | Int32Array | null | undefined) =>
      a ? arena.copy(a).byteOffset : 0
    const out = arena.f64(frames.length * joints.length * (matrices ? 16 : 3))
    this.exports.solve_range(
      desc,
      clipPtr,
      at(frames),
      frames.length,
      ws.byteOffset,
      at(scene?.rides),
      list,
      list ? at(scene?.colliders) : 0,
      at(joints),
      joints.length,
      Number(matrices),
      out.byteOffset,
    )
    const result = out.slice()
    arena.release(mark)
    return result
  }

  solve(
    skeleton: CompiledSkeleton,
    clip: CompiledClip | null,
    frame: number,
    pose: Pose,
    preview?: PosePreview,
    scene?: SceneInput,
  ): void {
    this.fresh()
    const desc = this.skeleton(skeleton)
    const work = this.work(skeleton, pose, desc)
    const clipPtr = clip ? this.clip(clip) : 0
    const collisions = scene?.collisions.length ? this.collisionList(scene.collisions) : 0
    const mark = this.arena.mark()
    const previewPtr = preview ? this.preview(preview, skeleton.controls.length) : 0
    const ride = scene?.ride ? this.arena.copy(scene.ride).byteOffset : 0
    const colliders = collisions ? this.arena.copy(scene!.colliders).byteOffset : 0
    this.exports.solve_pose(
      desc,
      clipPtr,
      frame,
      previewPtr,
      work.ws.byteOffset,
      ride,
      collisions,
      colliders,
    )
    this.arena.release(mark)
    this.copyOut(skeleton, pose, work)
  }

  private copyOut(skeleton: CompiledSkeleton, pose: Pose, { ws, at }: Work): void {
    const c = skeleton.count
    pose.local.set(ws.subarray(at.local, at.local + c * LOCAL_STRIDE))
    pose.world.set(ws.subarray(at.world, at.world + c * WORLD_STRIDE))
    pose.authored.set(ws.subarray(at.authored, at.authored + c * LOCAL_STRIDE))
    pose.controlLocal.set(ws.subarray(at.controlLocal, at.controlLocal + c * LOCAL_STRIDE))
    const limbs = skeleton.limbTips.length
    pose.targetWeights.set(ws.subarray(at.targetWeights, at.targetWeights + limbs))
    pose.pinWeights.set(ws.subarray(at.pinWeights, at.pinWeights + limbs))
    for (let limb = 0; limb < limbs; limb++) {
      pose.targets[limb]!.set(ws.subarray(at.targets + limb * 3, at.targets + limb * 3 + 3))
      pose.pinTransforms[limb]!.set(
        ws.subarray(at.pinTransforms + limb * 7, at.pinTransforms + limb * 7 + 7),
      )
    }
    const k = skeleton.controls.length
    pose.controlPositions.set(ws.subarray(at.controlPositions, at.controlPositions + k * 3))
    for (let i = 0; i < k; i++) pose.pinned[i] = ws[at.pinned + i]!
    const m = at.misc
    pose.ik.tip = ws[m + MISC.tip]!
    pose.ik.applied = ws[m + MISC.applied] !== 0
    pose.ik.target.set(ws.subarray(m + MISC.target, m + MISC.target + 3))
    pose.ik.fkRotations.set(ws.subarray(m + MISC.fk, m + MISC.fk + 8))
    pose.look.weight = ws[m + MISC.look]!
    pose.look.authored.set(ws.subarray(m + MISC.authored, m + MISC.authored + 4))
    pose.look.target.set(ws.subarray(m + MISC.lookTarget, m + MISC.lookTarget + 3))
    pose.look.forward.set(ws.subarray(m + MISC.forward, m + MISC.forward + 3))
  }
}
