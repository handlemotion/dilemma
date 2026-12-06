import type { JointRef } from '@dilemma/core'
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

type Point = readonly [number, number, number]

/** A key on a motion path, with its handles, all in world space. */
export interface MotionPathKey {
  frame: number
  position: Point
  in?: Point | undefined
  out?: Point | undefined
  /** The sides whose segment curves. A straight side's handle shows only on a hovered key. */
  curved?: { in: boolean; out: boolean } | undefined
}

/** One joint's path over a frame range, sampled by the app. */
export interface MotionPathData {
  joint: JointRef
  start: number
  end: number
  /** The path, as xyz triples. */
  points: Float32Array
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

const PATH_COLOR = '#9a9fa9'
const ARM_COLOR = '#7c818b'
const POINT_COLOR = '#4aa3ff'
const KEY_SIZE = 7
const HANDLE_SIZE = 5
const PICK_RADIUS = 7

const SHAPE = { ring: 0, square: 1 } as const

/** Hollow rings and squares a pixel thick in screen space, filled when hovered or held. */
function markerMaterial(pixelRatio: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { pixelRatio: { value: pixelRatio } },
    vertexShader: /* glsl */ `
      uniform float pixelRatio;
      attribute float size;
      attribute float shape;
      attribute float fill;
      varying float vShape;
      varying float vFill;
      varying float vSize;
      void main() {
        vShape = shape;
        vFill = fill;
        vSize = size * pixelRatio;
        gl_PointSize = vSize + 2.0 * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float pixelRatio;
      uniform vec3 color;
      varying float vShape;
      varying float vFill;
      varying float vSize;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * (vSize + 2.0 * pixelRatio);
        float radius = vSize * 0.5;
        float d = vShape > 0.5 ? max(abs(p.x), abs(p.y)) : length(p);
        float outer = 1.0 - smoothstep(radius - 0.5, radius + 0.5, d);
        float inner = 1.0 - smoothstep(radius - pixelRatio - 0.5, radius - pixelRatio + 0.5, d);
        float alpha = max(outer - inner, inner * vFill);
        if (alpha <= 0.0) discard;
        gl_FragColor = vec4(color, alpha);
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
  /** A straight side's handle, shown only while its key is hovered or held. */
  optional: boolean
}

const sameTarget = (a: MotionPathTarget | null, b: MotionPathTarget | null) =>
  !!a &&
  !!b &&
  a.part === b.part &&
  a.frame === b.frame &&
  a.joint.characterId === b.joint.characterId &&
  a.joint.joint === b.joint.joint

const sameKey = (a: MotionPathTarget | null, b: MotionPathTarget) =>
  !!a &&
  a.frame === b.frame &&
  a.joint.characterId === b.joint.characterId &&
  a.joint.joint === b.joint.joint

/**
 * Draws motion paths the way a vector tool draws a Bézier: a thin line, each key as a small
 * ring on it and each tangent handle as a small square on a thin arm. Picks them in screen space.
 */
export class MotionPaths {
  readonly group = new Group()
  private lines = new Group()
  /** Screen-space, since WebGL draws plain lines one pixel wide whatever their width. */
  private lineMaterial = new LineMaterial({
    color: PATH_COLOR,
    linewidth: 1.25,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    allowOverride: false,
  })
  private arms = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({
      color: ARM_COLOR,
      depthTest: false,
      depthWrite: false,
      allowOverride: false,
    }),
  )
  private markers: Points
  private markerMaterial: ShaderMaterial
  private markerList: Marker[] = []
  private paths: readonly MotionPathData[] = []
  private hovered: MotionPathTarget | null = null
  private held: MotionPathTarget | null = null

  constructor(pixelRatio: number) {
    this.group.visible = false
    this.markerMaterial = markerMaterial(pixelRatio)
    this.markerMaterial.uniforms.color = { value: rgb(POINT_COLOR) }
    this.markers = new Points(new BufferGeometry(), this.markerMaterial)
    this.markers.frustumCulled = false
    this.arms.frustumCulled = false
    this.lines.renderOrder = 3
    this.arms.renderOrder = 4
    this.markers.renderOrder = 6
    this.group.add(this.lines, this.arms, this.markers)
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
    const markers: Marker[] = []
    for (const path of paths) {
      for (const key of path.keys) {
        markers.push({
          joint: path.joint,
          frame: key.frame,
          part: 'key',
          point: new Vector3(...key.position),
          shape: SHAPE.ring,
          size: KEY_SIZE,
          optional: false,
        })
        if (!path.editable) continue
        for (const part of ['in', 'out'] as const) {
          const handle = key[part]
          if (!handle) continue
          markers.push({
            joint: path.joint,
            frame: key.frame,
            part,
            point: new Vector3(...handle),
            shape: SHAPE.square,
            size: HANDLE_SIZE,
            optional: !(key.curved?.[part] ?? true),
          })
        }
      }
    }
    this.markerList = markers
    this.paint()
  }

  /** Fill the hovered and held key or handle, and show a hovered key's straight handles. */
  setHighlight(hovered: MotionPathTarget | null, held: MotionPathTarget | null): void {
    const same = (a: MotionPathTarget | null, b: MotionPathTarget | null) =>
      a === b || sameTarget(a, b)
    if (same(hovered, this.hovered) && same(held, this.held)) return
    this.hovered = hovered
    this.held = held
    this.paint()
  }

  /** The nearest shown key or handle within reach of the pointer, handles first on a tie. */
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
      if (!this.shown(marker)) continue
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
    this.arms.geometry.dispose()
    ;(this.arms.material as LineBasicMaterial).dispose()
    this.markers.geometry.dispose()
    this.markerMaterial.dispose()
  }

  /** Curved handles always show; a straight one only while its key is hovered or held. */
  private shown(marker: Marker): boolean {
    return !marker.optional || sameKey(this.hovered, marker) || sameKey(this.held, marker)
  }

  private paint(): void {
    const shown = this.markerList.filter((marker) => this.shown(marker))
    const arms: number[] = []
    for (const marker of shown) {
      if (marker.part === 'key') continue
      const key = this.markerList.find((other) => other.part === 'key' && sameKey(other, marker))
      if (key) arms.push(...key.point.toArray(), ...marker.point.toArray())
    }
    this.arms.geometry.dispose()
    this.arms.geometry = new BufferGeometry()
    if (arms.length)
      this.arms.geometry.setAttribute('position', new BufferAttribute(new Float32Array(arms), 3))
    this.arms.visible = arms.length > 0
    // Rings draw over handles, so a key stays readable where its handle sits on it.
    const ordered = shown.toSorted(
      (a, b) => (a.part === 'key' ? 1 : 0) - (b.part === 'key' ? 1 : 0),
    )
    const n = ordered.length
    const position = new Float32Array(n * 3)
    const size = new Float32Array(n)
    const shape = new Float32Array(n)
    const fill = new Float32Array(n)
    ordered.forEach((marker, i) => {
      const active = sameTarget(marker, this.held) || sameTarget(marker, this.hovered)
      marker.point.toArray(position, i * 3)
      size[i] = marker.size + (active ? 2 : 0)
      shape[i] = marker.shape
      fill[i] = active ? 1 : 0
    })
    this.markers.geometry.dispose()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(position, 3))
    geometry.setAttribute('size', new BufferAttribute(size, 1))
    geometry.setAttribute('shape', new BufferAttribute(shape, 1))
    geometry.setAttribute('fill', new BufferAttribute(fill, 1))
    this.markers.geometry = geometry
    this.markers.visible = n > 0
  }
}

function sameJoint(a: JointRef, b: JointRef): boolean {
  return a.characterId === b.characterId && a.joint === b.joint
}

/** In display space: the markers are flat screen-space UI, drawn without color management. */
function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}
