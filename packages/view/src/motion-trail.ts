import type { JointRef } from '@dilemma/core'
import { WORLD_STRIDE, type Pose } from '@dilemma/solve'
import { BufferAttribute, BufferGeometry, Group, Points, PointsMaterial } from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'

export interface MotionTrailData {
  joint: JointRef
  start: number
  end: number
  points: Float32Array
  keyPoints: Float32Array
}

export class MotionTrail {
  readonly group = new Group()
  /** A screen-space line: WebGL draws plain lines one pixel wide whatever their width. */
  private line = new Line2(
    new LineGeometry(),
    new LineMaterial({
      color: '#007be6',
      linewidth: 2,
      depthTest: false,
      depthWrite: false,
      allowOverride: false,
    }),
  )
  private keys = new Points(
    new BufferGeometry(),
    new PointsMaterial({
      color: '#007be6',
      size: 5,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      allowOverride: false,
    }),
  )
  private position = new BufferAttribute(new Float32Array(3), 3)
  private cursor = new Points(
    new BufferGeometry().setAttribute('position', this.position),
    new PointsMaterial({
      color: '#fa4c4d',
      size: 7,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      allowOverride: false,
    }),
  )
  private data: MotionTrailData | null = null

  constructor() {
    this.group.visible = false
    this.line.renderOrder = 3
    this.keys.renderOrder = 4
    this.cursor.renderOrder = 5
    this.cursor.frustumCulled = false
    this.group.add(this.line, this.keys, this.cursor)
  }

  setData(data: MotionTrailData | null): void {
    this.data = data
    this.group.visible = data !== null
    this.cursor.visible = false
    const points = data?.points
    this.line.geometry.dispose()
    this.line.geometry = new LineGeometry()
    // A line needs two points.
    this.line.visible = !!points && points.length >= 6
    if (this.line.visible) this.line.geometry.setPositions(points!)
    const keyPoints = data?.keyPoints
    this.keys.geometry.dispose()
    this.keys.geometry = new BufferGeometry()
    this.keys.visible = !!keyPoints?.length
    if (keyPoints?.length)
      this.keys.geometry.setAttribute('position', new BufferAttribute(keyPoints, 3))
  }

  setFrame(characterId: string, frame: number, pose: Pose): void {
    const data = this.data
    if (data?.joint.characterId !== characterId) return
    this.cursor.visible = frame >= data.start && frame <= data.end
    if (!this.cursor.visible) return
    const offset = data.joint.joint * WORLD_STRIDE + 12
    this.position.setXYZ(0, pose.world[offset]!, pose.world[offset + 1]!, pose.world[offset + 2]!)
    this.position.needsUpdate = true
  }

  dispose(): void {
    for (const object of [this.line, this.keys, this.cursor]) {
      object.geometry.dispose()
      object.material.dispose()
    }
  }
}
