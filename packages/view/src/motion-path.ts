import type { JointRef } from '@dilemma/core'
import { WORLD_STRIDE } from '@dilemma/solve'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  NormalBlending,
  Points,
  ShaderMaterial,
  Vector3,
  type Camera,
} from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'

/** Which part of a key on a motion path: the key itself or one of its tangent handles. */
export type MotionPathPart = 'key' | 'in' | 'out'

/** A key on a motion path, with its handles, all in world space. */
export interface MotionPathKey {
  frame: number
  position: readonly [number, number, number]
  in?: readonly [number, number, number] | undefined
  out?: readonly [number, number, number] | undefined
}

/** One joint's path over a frame range, sampled by the app. */
export interface MotionPathData {
  joint: JointRef
  start: number
  end: number
  /** The path, as xyz triples. */
  points: Float32Array
  /** One position per whole frame, for spacing ticks. Empty when frames would crowd. */
  frames: Float32Array
  keys: readonly MotionPathKey[]
  /** Keys and handles can be dragged. */
  editable: boolean
}

/** A key or handle on a path, as the app names it. */
export interface MotionPathTarget {
  joint: JointRef
  frame: number
  part: MotionPathPart
}

export interface MotionPathHit extends MotionPathTarget {
  /** The world position of what was hit. */
  point: Vector3
  distance: number
}

const PATH_COLOR = '#c6cad3'
const KEY_COLOR = '#3d9bff'
const HANDLE_COLOR = '#3d9bff'
const TICK_COLOR = '#9da2ad'
const CURRENT_COLOR = '#fa4c4d'
const KEY_SIZE = 9
const HANDLE_SIZE = 7
const TICK_SIZE = 3
const CURRENT_SIZE = 8
const PICK_RADIUS = 8

const SHAPE = { ring: 0, square: 1, dot: 2 } as const

/** Round rings, square outlines and dots in screen pixels, filled when hovered or held. */
function markerMaterial(pixelRatio: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { pixelRatio: { value: pixelRatio } },
    vertexShader: /* glsl */ `
      uniform float pixelRatio;
      attribute float size;
      attribute float shape;
      attribute float fill;
      attribute vec3 color;
      varying float vShape;
      varying float vFill;
      varying float vSize;
      varying vec3 vColor;
      void main() {
        vShape = shape;
        vFill = fill;
        vColor = color;
        vSize = size * pixelRatio;
        gl_PointSize = vSize + 2.0 * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float pixelRatio;
      varying float vShape;
      varying float vFill;
      varying float vSize;
      varying vec3 vColor;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * (vSize + 2.0 * pixelRatio);
        float radius = vSize * 0.5;
        float d = vShape > 0.5 && vShape < 1.5 ? max(abs(p.x), abs(p.y)) : length(p);
        float outer = 1.0 - smoothstep(radius - 0.5, radius + 0.5, d);
        if (outer <= 0.0) discard;
        float stroke = 1.25 * pixelRatio;
        float inner = 1.0 - smoothstep(radius - stroke - 0.5, radius - stroke + 0.5, d);
        float solid = vShape > 1.5 ? 1.0 : vFill;
        vec3 core = mix(vec3(0.11, 0.115, 0.13), vColor, solid);
        float alpha = mix(outer, outer * mix(0.55, 1.0, solid), inner);
        gl_FragColor = vec4(mix(vColor, core, inner), alpha);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    allowOverride: false,
  })
}

interface Marker extends MotionPathTarget {
  point: Vector3
  shape: number
  size: number
  color: string
}

const sameTarget = (a: MotionPathTarget | null, b: MotionPathTarget | null) =>
  !!a &&
  !!b &&
  a.part === b.part &&
  a.frame === b.frame &&
  a.joint.characterId === b.joint.characterId &&
  a.joint.joint === b.joint.joint

/**
 * Draws motion paths: the path itself, a tick per frame for spacing, each key as a ring
 * and each tangent handle as a square on a thin arm. Picks keys and handles in screen space.
 */
export class MotionPaths {
  readonly group = new Group()
  private lines = new Group()
  /** Screen-space, since WebGL draws plain lines one pixel wide whatever their width. */
  private lineMaterial = new LineMaterial({
    color: PATH_COLOR,
    linewidth: 2,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
    depthWrite: false,
    allowOverride: false,
  })
  private arms = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({
      color: HANDLE_COLOR,
      transparent: true,
      opacity: 0.6,
      depthTest: false,
      depthWrite: false,
      allowOverride: false,
    }),
  )
  private ticks: Points
  private markers: Points
  private current: Points
  private markerList: Marker[] = []
  private paths: readonly MotionPathData[] = []
  private hovered: MotionPathTarget | null = null
  private held: MotionPathTarget | null = null

  constructor(pixelRatio: number) {
    this.group.visible = false
    this.ticks = new Points(new BufferGeometry(), markerMaterial(pixelRatio))
    this.markers = new Points(new BufferGeometry(), markerMaterial(pixelRatio))
    this.current = new Points(new BufferGeometry(), markerMaterial(pixelRatio))
    for (const object of [this.ticks, this.markers, this.current, this.arms]) {
      object.frustumCulled = false
    }
    this.lines.renderOrder = 3
    this.arms.renderOrder = 4
    this.ticks.renderOrder = 4
    this.current.renderOrder = 5
    this.markers.renderOrder = 6
    this.group.add(this.lines, this.arms, this.ticks, this.current, this.markers)
  }

  get visible(): boolean {
    return this.group.visible
  }

  setData(paths: readonly MotionPathData[]): void {
    this.paths = paths
    this.group.visible = paths.length > 0
    for (const line of this.lines.children as Line2[]) line.geometry.dispose()
    this.lines.clear()
    for (const path of paths) {
      // A line needs two points.
      if (path.points.length < 6) continue
      const geometry = new LineGeometry()
      geometry.setPositions(path.points)
      const line = new Line2(geometry, this.lineMaterial)
      line.frustumCulled = false
      line.renderOrder = 3
      this.lines.add(line)
    }
    // One playhead dot per path, sized to nothing while the playhead is outside its range.
    this.setPoints(
      this.current,
      paths.map(() => ({
        point: new Vector3(),
        shape: SHAPE.dot,
        size: 0,
        color: CURRENT_COLOR,
        fill: 1,
      })),
    )
    const ticks = paths.flatMap((path) => Array.from(path.frames))
    this.setPoints(
      this.ticks,
      Array.from({ length: ticks.length / 3 }, (_, i) => ({
        point: new Vector3(ticks[i * 3], ticks[i * 3 + 1], ticks[i * 3 + 2]),
        shape: SHAPE.dot,
        size: TICK_SIZE,
        color: TICK_COLOR,
        fill: 1,
      })),
    )
    const markers: Marker[] = []
    const arms: number[] = []
    for (const path of paths) {
      for (const key of path.keys) {
        const position = new Vector3(...key.position)
        for (const part of ['in', 'out'] as const) {
          const handle = key[part]
          if (!handle || !path.editable) continue
          arms.push(...key.position, ...handle)
          markers.push({
            joint: path.joint,
            frame: key.frame,
            part,
            point: new Vector3(...handle),
            shape: SHAPE.square,
            size: HANDLE_SIZE,
            color: HANDLE_COLOR,
          })
        }
        markers.push({
          joint: path.joint,
          frame: key.frame,
          part: 'key',
          point: position,
          shape: SHAPE.ring,
          size: KEY_SIZE,
          color: KEY_COLOR,
        })
      }
    }
    this.arms.geometry.dispose()
    this.arms.geometry = new BufferGeometry()
    if (arms.length)
      this.arms.geometry.setAttribute('position', new BufferAttribute(new Float32Array(arms), 3))
    this.arms.visible = arms.length > 0
    this.markerList = markers
    this.paintMarkers()
  }

  /** Fill the hovered and held key or handle. */
  setHighlight(hovered: MotionPathTarget | null, held: MotionPathTarget | null): void {
    const same = (a: MotionPathTarget | null, b: MotionPathTarget | null) =>
      a === b || sameTarget(a, b)
    if (same(hovered, this.hovered) && same(held, this.held)) return
    this.hovered = hovered
    this.held = held
    this.paintMarkers()
  }

  /** Mark where each of a character's paths is at the playhead, from its solved world matrices. */
  setFrame(characterId: string, frame: number, world: ArrayLike<number>): void {
    const position = this.current.geometry.getAttribute('position') as BufferAttribute | undefined
    const size = this.current.geometry.getAttribute('size') as BufferAttribute | undefined
    if (!position || !size) return
    this.paths.forEach(({ joint, start, end }, i) => {
      if (joint.characterId !== characterId) return
      const offset = joint.joint * WORLD_STRIDE + 12
      position.setXYZ(i, world[offset]!, world[offset + 1]!, world[offset + 2]!)
      size.setX(i, frame >= start && frame <= end ? CURRENT_SIZE : 0)
    })
    position.needsUpdate = true
    size.needsUpdate = true
  }

  /** The nearest key or handle within reach of the pointer, handles first on a tie. */
  pick(
    x: number,
    y: number,
    width: number,
    height: number,
    camera: Camera,
    accept: (joint: JointRef) => boolean = () => true,
  ): MotionPathHit | null {
    if (!this.group.visible) return null
    let best: MotionPathHit | null = null
    const p = new Vector3()
    for (const marker of this.markerList) {
      if (!this.paths.find(({ joint }) => sameJoint(joint, marker.joint))?.editable) continue
      if (!accept(marker.joint)) continue
      p.copy(marker.point).project(camera)
      if (p.z < -1 || p.z > 1) continue
      const distance = Math.hypot(((p.x + 1) * width) / 2 - x, ((1 - p.y) * height) / 2 - y)
      if (distance > PICK_RADIUS) continue
      const bias = marker.part === 'key' ? 1 : 0
      if (!best || distance + bias < best.distance + (best.part === 'key' ? 1 : 0)) {
        best = {
          joint: marker.joint,
          frame: marker.frame,
          part: marker.part,
          point: marker.point.clone(),
          distance,
        }
      }
    }
    return best
  }

  dispose(): void {
    for (const line of this.lines.children as Line2[]) line.geometry.dispose()
    this.lineMaterial.dispose()
    for (const object of [this.arms, this.ticks, this.markers, this.current]) {
      object.geometry.dispose()
      ;(object.material as ShaderMaterial).dispose()
    }
  }

  private paintMarkers(): void {
    this.setPoints(
      this.markers,
      this.markerList.map((marker) => {
        const active = sameTarget(marker, this.held) || sameTarget(marker, this.hovered)
        return { ...marker, fill: active ? 1 : 0, size: marker.size + (active ? 2 : 0) }
      }),
    )
  }

  private setPoints(
    object: Points,
    points: { point: Vector3; shape: number; size: number; color: string; fill: number }[],
  ): void {
    object.geometry.dispose()
    const geometry = new BufferGeometry()
    const n = points.length
    const position = new Float32Array(n * 3)
    const color = new Float32Array(n * 3)
    const size = new Float32Array(n)
    const shape = new Float32Array(n)
    const fill = new Float32Array(n)
    points.forEach((entry, i) => {
      entry.point.toArray(position, i * 3)
      color.set(rgb(entry.color), i * 3)
      size[i] = entry.size
      shape[i] = entry.shape
      fill[i] = entry.fill
    })
    geometry.setAttribute('position', new BufferAttribute(position, 3))
    geometry.setAttribute('color', new BufferAttribute(color, 3))
    geometry.setAttribute('size', new BufferAttribute(size, 1))
    geometry.setAttribute('shape', new BufferAttribute(shape, 1))
    geometry.setAttribute('fill', new BufferAttribute(fill, 1))
    object.geometry = geometry
    object.visible = n > 0
  }
}

function sameJoint(a: JointRef, b: JointRef): boolean {
  return a.characterId === b.characterId && a.joint === b.joint
}

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  // Colors stay in display space: the markers are drawn as flat screen-space UI.
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}
