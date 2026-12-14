import type { PosePreview } from './pose.ts'
import {
  CURVE_STRIDE,
  LOCAL_STRIDE,
  WORLD_STRIDE,
  type CompiledClip,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'
import type { RangeRequest, RangeScene } from './range.ts'
import { PoseBridge, type SceneInput } from './wasm-pose.ts'

/**
 * The Rust solve (`packages/solve/rust`) compiled to WebAssembly, and the flag that picks it.
 *
 * Memory is fixed at 64 MiB and never grows, so a typed array taken from `Arena` stays valid for
 * as long as the module lives. Arrays go in once, when a skeleton or clip is loaded; a solve
 * call passes offsets and allocates nothing.
 */

type Bytes = ArrayBuffer | ArrayBufferView

interface Memory {
  readonly buffer: ArrayBuffer
}
interface Instance {
  exports: unknown
}
// solve compiles without the DOM types, so the one global it needs is declared here.
declare const WebAssembly: {
  instantiate(bytes: Bytes): Promise<{ instance: Instance }>
}

export interface SolveExports {
  memory: Memory
  heap_base(): number
  local_stride(): number
  world_stride(): number
  curve_stride(): number
  hypot_into(values: number, count: number, out: number): void
  rotation_axis_into(q: number, axis: number, out: number): void
  bezier_into(args: number, out: number): void
  skin_positions(
    positions: number,
    skinIndex: number,
    skinWeight: number,
    count: number,
    bones: number,
    boneCount: number,
    after: number,
    out: number,
  ): void
  workspace_len_of(skeleton: number): number
  solve_range(
    skeleton: number,
    clip: number,
    frames: number,
    count: number,
    workspace: number,
    rides: number,
    collisions: number,
    colliders: number,
    joints: number,
    jointCount: number,
    matrices: number,
    out: number,
  ): void
  solve_pose(
    skeleton: number,
    clip: number,
    frame: number,
    preview: number,
    workspace: number,
    parent: number,
    collisions: number,
    colliders: number,
  ): void
}

type Typed = Float64Array | Float32Array | Int32Array | Uint16Array | Uint8Array

/** A bump allocator over the module's memory. `reset` frees everything at once. */
export class Arena {
  private readonly base: number
  private next: number
  private readonly size: number
  /** Counts `reset`s, so anything cached by address knows its copies are gone. */
  epoch = 0

  private readonly memory: Memory

  constructor(memory: Memory, base: number) {
    this.memory = memory
    this.base = this.next = (base + 7) & ~7
    this.size = memory.buffer.byteLength
  }

  private take(bytes: number): number {
    const at = this.next
    if (at + bytes > this.size) throw new Error('solve wasm memory is full')
    this.next = (at + bytes + 7) & ~7
    return at
  }

  f64(length: number): Float64Array {
    return new Float64Array(this.memory.buffer, this.take(length * 8), length)
  }

  f32(length: number): Float32Array {
    return new Float32Array(this.memory.buffer, this.take(length * 4), length)
  }

  /** A copy of `source` in wasm memory, of the same type. */
  copy<T extends Typed>(source: T): T {
    const Type = source.constructor as new (b: ArrayBuffer, o: number, n: number) => T
    const view = new Type(this.memory.buffer, this.take(source.byteLength), source.length)
    ;(view as Typed).set(source as never)
    return view
  }

  reset(): void {
    this.next = this.base
    this.epoch++
  }

  /** A point to `release` back to, for arrays that live for one call. */
  mark(): number {
    return this.next
  }

  release(mark: number): void {
    this.next = mark
  }
}

/**
 * The ported functions, with the signatures of their TypeScript twins. Every array argument must
 * come from `arena`: the call passes its byte offset.
 */
export class SolveWasm {
  readonly arena: Arena

  readonly exports: SolveExports

  private bridge: PoseBridge

  private constructor(exports: SolveExports) {
    this.exports = exports
    this.arena = new Arena(exports.memory, exports.heap_base())
    this.bridge = new PoseBridge(this.arena, exports)
    if (
      exports.local_stride() !== LOCAL_STRIDE ||
      exports.world_stride() !== WORLD_STRIDE ||
      exports.curve_stride() !== CURVE_STRIDE
    ) {
      throw new Error('solve wasm was built with different strides than skeleton.ts')
    }
  }

  static async load(bytes: Bytes): Promise<SolveWasm> {
    const { instance } = await WebAssembly.instantiate(bytes)
    return new SolveWasm(instance.exports as SolveExports)
  }

  /**
   * `solvePose` in one call: the skeleton and clip are copied into wasm memory the first time
   * they are seen, and the result is copied back into `pose`.
   */
  solvePose = (
    skeleton: CompiledSkeleton,
    clip: CompiledClip | null,
    frame: number,
    pose: Pose,
    preview?: PosePreview,
    scene?: SceneInput,
  ): void => {
    try {
      this.bridge.solve(skeleton, clip, frame, pose, preview, scene)
    } catch (error) {
      // Memory is a bump arena: when it fills, start over and copy what is still in use again.
      if (!(error instanceof Error) || !error.message.includes('memory is full')) throw error
      this.arena.reset()
      this.bridge.solve(skeleton, clip, frame, pose, preview, scene)
    }
  }

  /** `solveRange` in one wasm call, see `range.ts`. */
  solveRange = (request: RangeRequest, scene?: RangeScene): Float64Array => {
    try {
      return this.bridge.range(request, scene)
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('memory is full')) throw error
      this.arena.reset()
      return this.bridge.range(request, scene)
    }
  }

  hypotInto = (
    values: Float64Array,
    offset: number,
    count: number,
    out: Float64Array,
    at: number,
  ): void => {
    this.exports.hypot_into(values.byteOffset + offset * 8, count, out.byteOffset + at * 8)
  }

  rotationAxisInto = (
    q: Float64Array,
    o: number,
    axis: number,
    out: Float64Array,
    at: number,
  ): void => {
    this.exports.rotation_axis_into(q.byteOffset + o * 8, axis, out.byteOffset + at * 8)
  }

  /**
   * Linear blend skinning of `count` positions into `out` (f32 xyz). `bones` is one column-major
   * 4x4 per bone, `after` one 4x4 applied to the blended point. All arrays come from `arena`.
   */
  skinPositions = (
    positions: Float32Array,
    skinIndex: Uint16Array,
    skinWeight: Float32Array,
    bones: Float64Array,
    after: Float64Array,
    out: Float32Array,
  ): void => {
    this.exports.skin_positions(
      positions.byteOffset,
      skinIndex.byteOffset,
      skinWeight.byteOffset,
      positions.length / 3,
      bones.byteOffset,
      bones.length / 16,
      after.byteOffset,
      out.byteOffset,
    )
  }

  bezierInto = (args: Float64Array, o: number, out: Float64Array, at: number): void => {
    this.exports.bezier_into(args.byteOffset + o * 8, out.byteOffset + at * 8)
  }
}

export type SolverBackend = 'ts' | 'wasm'

let backend: SolverBackend = 'ts'
let loaded: SolveWasm | null = null

/** Pick the solver. `'ts'` is the default; `'wasm'` needs a loaded module. */
export function setSolverBackend(next: 'ts'): void
export function setSolverBackend(next: 'wasm', module: SolveWasm): void
export function setSolverBackend(next: SolverBackend, module?: SolveWasm): void {
  if (next === 'wasm') {
    if (!module) throw new Error('the wasm solver needs a loaded SolveWasm')
    loaded = module
  }
  backend = next
}

export function solverBackend(): SolverBackend {
  return backend
}

/** The module to call when `solverBackend()` is `'wasm'`. */
export function solveWasm(): SolveWasm | null {
  return backend === 'wasm' ? loaded : null
}
