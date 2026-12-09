import { controlKind, isEffector, LOOK_CONTROL, type ControlId, type JointRef } from '@dilemma/core'
import { controlIndex, WORLD_STRIDE, type CompiledSkeleton, type Pose } from '@dilemma/solve'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Matrix4,
  Quaternion,
  Vector3,
  type Camera,
} from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { SELECTION_COLOR } from './selection-outline.ts'

const HIT_TOLERANCE = 7
const FK_PICK_BIAS = 4

/** A unit circle in the XZ plane, so its normal is +Y. */
function circle(count = 48): number[] {
  const points: number[] = []
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2
    const b = ((i + 1) / count) * Math.PI * 2
    points.push(Math.cos(a), 0, Math.sin(a), Math.cos(b), 0, Math.sin(b))
  }
  return points
}

/** The twelve edges of a cube from -1 to 1. */
function cube(): number[] {
  const points: number[] = []
  for (let axis = 0; axis < 3; axis++) {
    for (const u of [-1, 1]) {
      for (const v of [-1, 1]) {
        const a = [0, 0, 0]
        a[(axis + 1) % 3] = u
        a[(axis + 2) % 3] = v
        const b = [...a]
        a[axis] = -1
        b[axis] = 1
        points.push(...a, ...b)
      }
    }
  }
  return points
}

/** A flat outline in the XZ plane, running along +X from the heel to the toes. */
function sole(): number[] {
  const corners = [
    [-0.3, 0, -0.2],
    [0.85, 0, -0.26],
    [1, 0, 0],
    [0.85, 0, 0.26],
    [-0.3, 0, 0.2],
    [-0.38, 0, 0],
  ]
  return corners.flatMap((corner, i) => [...corner, ...corners[(i + 1) % corners.length]!])
}

/** Three crossed diamonds, the usual locator for a pole vector. */
function locator(): number[] {
  const points: number[] = []
  const axes = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  for (let i = 0; i < 3; i++) {
    const a = axes[i]!
    const b = axes[(i + 1) % 3]!
    const diamond = [a, b, a.map((v) => -v), b.map((v) => -v)]
    diamond.forEach((corner, k) => points.push(...corner, ...diamond[(k + 1) % 4]!))
  }
  return points
}

/** A ring with a crosshair through it, flat in the XZ plane, for where the head looks. */
function sight(): number[] {
  const points = circle(32)
  for (const [x, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const)
    points.push(x * 0.45, 0, z * 0.45, x * 1.45, 0, z * 1.45)
  return points
}

const shapes = { circle: circle(), cube: cube(), sole: sole(), locator: locator(), sight: sight() }
type Shape = keyof typeof shapes

function shapeFor(id: ControlId, hand: boolean): Shape {
  const kind = controlKind(id)
  if (kind === 'bend') return 'locator'
  if (id === LOOK_CONTROL) return 'sight'
  if (kind === 'target') return hand ? 'cube' : 'sole'
  return 'circle'
}

/** Center controls are yellow, left blue and right red, the colors animators expect. */
function side(id: ControlId): 'center' | 'left' | 'right' {
  return id.includes('.L/') ? 'left' : id.includes('.R/') ? 'right' : 'center'
}

/**
 * Limb ring radii as a fraction of the forearm, from the tip up: wrist, elbow, shoulder and
 * clavicle on a hand, ankle, knee and hip on a foot. They fit any character size.
 */
const HAND_RINGS = [0.36, 0.38, 0.46, 0.3]
const FOOT_RINGS = [0.4, 0.48, 0.62, 0.62]

/** Thin lines tested against depth, so the body hides them like any object in the scene. */
const strokeMaterial = (color: string, linewidth = 1.75) =>
  new LineMaterial({ color, linewidth, allowOverride: false })

interface Marker {
  id: ControlId
  index: number
  stroke: LineSegments2
  tether: Line | null
  points: Float32Array
}

/**
 * Pose controls are curves in the scene, like the NURBS controls of a
 * production rig: rings around the joints they turn, a box on each hand, a
 * sole under each foot and a locator for each pole. They follow the pose and
 * scale with the character.
 */
export class PoseControls {
  readonly group = new Group()
  private materials = {
    center: strokeMaterial('#d9a400'),
    left: strokeMaterial('#1f6fd6'),
    right: strokeMaterial('#d23c3c'),
    pinned: strokeMaterial('#12816a'),
    warning: strokeMaterial('#d9802a'),
    selected: strokeMaterial(SELECTION_COLOR, 2.5),
  }
  private geometries = new Map<Shape, LineSegmentsGeometry>()
  private tetherMaterial = new LineBasicMaterial({
    color: '#d9802a',
    depthTest: false,
    depthWrite: false,
    allowOverride: false,
  })
  /** The line from the head to the target it is turning toward. */
  private sightline = new Line(
    new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(6), 3)),
    new LineBasicMaterial({
      color: '#d9a400',
      transparent: true,
      opacity: 0.55,
      allowOverride: false,
    }),
  )
  private markers: Marker[]
  /** How many FK rings each limb has, indexed like the skeleton's effectors. */
  private ringCounts: number[]
  private children: number[][]
  private center = new Vector3()
  private a = new Vector3()
  private b = new Vector3()
  private axisX = new Vector3()
  private axisY = new Vector3()
  private axisZ = new Vector3()
  private scale = new Vector3()
  private basis = new Matrix4()
  private rotation = new Quaternion()
  private up = new Vector3(0, 1, 0)
  /** The forearm length in the current pose, the unit every control is sized in. */
  private unit = 0

  constructor(
    private characterId: string,
    private skeleton: CompiledSkeleton,
  ) {
    this.group.visible = false
    this.sightline.visible = false
    this.sightline.frustumCulled = false
    this.group.add(this.sightline)
    this.children = Array.from({ length: skeleton.count }, () => [])
    for (let joint = 0; joint < skeleton.count; joint++) {
      const parent = skeleton.parents[joint]!
      if (parent >= 0) this.children[parent]!.push(joint)
    }
    this.ringCounts = skeleton.effectors.map((effector) => {
      const component = effector.slice(0, -'ik'.length)
      return skeleton.controlIds.filter(
        (id) => id.startsWith(component) && controlKind(id) === 'fk',
      ).length
    })
    this.markers = skeleton.controlIds.map((id, index) => {
      const shape = shapeFor(id, this.isHand(id))
      let geometry = this.geometries.get(shape)
      if (!geometry) {
        geometry = new LineSegmentsGeometry().setPositions(shapes[shape])
        this.geometries.set(shape, geometry)
      }
      const stroke = new LineSegments2(geometry, this.materials[side(id)])
      stroke.visible = false
      stroke.matrixAutoUpdate = false
      stroke.frustumCulled = false
      this.group.add(stroke)
      const tether = isEffector(id)
        ? new Line(
            new BufferGeometry().setAttribute(
              'position',
              new BufferAttribute(new Float32Array(6), 3),
            ),
            this.tetherMaterial,
          )
        : null
      if (tether) {
        tether.visible = false
        tether.frustumCulled = false
        tether.renderOrder = 1099
        this.group.add(tether)
      }
      return { id, index, stroke, tether, points: new Float32Array(shapes[shape]) }
    })
  }

  update(
    pose: Pose,
    show: boolean,
    selected: ControlId | undefined,
    _camera: Camera,
    height: number,
  ): void {
    this.group.visible = show && height > 0
    if (!this.group.visible) return
    this.unit = this.forearm(pose)
    this.sightline.visible = false
    for (const marker of this.markers) {
      const { id, index, stroke, tether } = marker
      const joint = this.skeleton.controls[index]!
      const visible = joint >= 0 && this.unit > 0 && this.place(marker, pose, joint)
      stroke.visible = visible
      if (tether) tether.visible = false
      if (!visible) continue
      if (tether) {
        this.a.fromArray(pose.world, joint * WORLD_STRIDE + 12)
        this.b.fromArray(pose.controlPositions, index * 3)
        // A position error below half a millimeter is invisible at posing distances.
        tether.visible = this.a.distanceToSquared(this.b) > 0.0005 ** 2
        if (tether.visible) {
          const points = tether.geometry.getAttribute('position')
          points.setXYZ(0, this.a.x, this.a.y, this.a.z)
          points.setXYZ(1, this.b.x, this.b.y, this.b.z)
          points.needsUpdate = true
        }
      }
      if (id === LOOK_CONTROL && pose.look.weight > 0) {
        const points = this.sightline.geometry.getAttribute('position')
        this.a.fromArray(pose.world, joint * WORLD_STRIDE + 12)
        this.b.fromArray(pose.controlPositions, index * 3)
        points.setXYZ(0, this.a.x, this.a.y, this.a.z)
        points.setXYZ(1, this.b.x, this.b.y, this.b.z)
        points.needsUpdate = true
        this.sightline.visible = true
      }
      const active = selected === id
      stroke.material = active
        ? this.materials.selected
        : tether?.visible
          ? this.materials.warning
          : pose.pinned[index]
            ? this.materials.pinned
            : this.materials[side(id)]
    }
  }

  private position(target: Vector3, pose: Pose, joint: number): Vector3 {
    return target.fromArray(pose.world, joint * WORLD_STRIDE + 12)
  }

  private controlJoint(id: ControlId): number {
    const index = controlIndex(this.skeleton, id)
    return index >= 0 ? this.skeleton.controls[index]! : -1
  }

  /** The limb a control belongs to, as an index into the skeleton's limbs, or -1. */
  private limbOf(id: ControlId): number {
    const component = id.slice(0, id.indexOf('/'))
    return this.skeleton.effectors.indexOf(`${component}/ik`)
  }

  private isHand(id: ControlId): boolean {
    return Boolean(this.skeleton.hands[this.limbOf(id)])
  }

  /** The first hand's forearm, or a foot's shin scaled down to one. */
  private forearm(pose: Pose): number {
    const { limbTips, hands, parents } = this.skeleton
    for (const hand of [1, 0]) {
      for (let limb = 0; limb < limbTips.length; limb++) {
        if (hands[limb] !== hand) continue
        const tip = limbTips[limb]!
        const length = this.position(this.a, pose, tip).distanceTo(
          this.position(this.b, pose, parents[tip]!),
        )
        if (length > 0) return hand ? length : length * 0.8
      }
    }
    return 0
  }

  /** Position, orient and size one control from the current pose. */
  private place(marker: Marker, pose: Pose, joint: number): boolean {
    const { id, index, stroke } = marker
    const kind = controlKind(id)
    const name = id.slice(id.indexOf('/') + 1)
    const limb = this.limbOf(id)
    const center = this.center
    let size: number
    this.scale.set(1, 1, 1)
    if (kind === 'bend') {
      center.fromArray(pose.controlPositions, index * 3)
      this.rotation.identity()
      size = this.unit * 0.09
    } else if (id === LOOK_CONTROL) {
      // The sight faces the head it aims.
      center.fromArray(pose.controlPositions, index * 3)
      this.axisY.subVectors(this.position(this.a, pose, joint), center)
      if (this.axisY.lengthSq() < 1e-12) this.axisY.set(0, 0, -1)
      this.rotation.setFromUnitVectors(this.up, this.axisY.normalize())
      size = this.unit * 0.25
    } else if (kind === 'target' && this.isHand(id)) {
      center.fromArray(pose.controlPositions, index * 3)
      this.jointFrame(pose, joint)
      size = this.unit * 0.24
      this.scale.set(1, 0.7, 1)
    } else if (kind === 'target') {
      center.fromArray(pose.controlPositions, index * 3)
      size = this.soleFrame(pose, joint, center)
    } else if (kind === 'fk') {
      // A ring faces down its bone. A chain ring is sized to its bone, so fingers get small
      // rings, and a limb ring to the limb part it turns.
      this.position(center, pose, joint)
      const following = this.controlJoint(`${id.slice(0, id.lastIndexOf('/'))}/${Number(name) + 1}`)
      // A limb's last ring faces along the bone above it, like a wrist along the forearm.
      const next = following >= 0 || limb >= 0 ? following : (this.children[joint]![0] ?? -1)
      const parent = this.skeleton.parents[joint]!
      if (next >= 0) this.axisY.subVectors(this.position(this.a, pose, next), center)
      else if (parent >= 0) this.axisY.subVectors(center, this.position(this.a, pose, parent))
      if (this.axisY.lengthSq() < 1e-12) return false
      const bone = this.axisY.length()
      this.rotation.setFromUnitVectors(this.up, this.axisY.normalize())
      const rings = this.skeleton.hands[limb] ? HAND_RINGS : FOOT_RINGS
      const fromTip = (this.ringCounts[limb] ?? 0) - Number(name)
      size =
        limb >= 0
          ? this.unit * (rings[fromTip] ?? 0.3)
          : Math.min(this.unit * 0.3, Math.max(this.unit * 0.05, bone * 0.45))
    } else {
      // Body rings lie across the spine so they tilt with the torso.
      this.position(center, pose, joint)
      const chest = this.controlJoint('spine/chest')
      const parent = this.skeleton.parents[joint]!
      if (id === 'spine/hips' && chest >= 0)
        this.axisY.subVectors(this.position(this.a, pose, chest), center)
      else if (parent >= 0) this.axisY.subVectors(center, this.position(this.a, pose, parent))
      else this.axisY.copy(this.up)
      if (this.axisY.lengthSq() < 1e-12) this.axisY.copy(this.up)
      this.rotation.setFromUnitVectors(this.up, this.axisY.normalize())
      size = this.bodyRadius(pose, id, center)
    }
    if (!(size > 0) || !Number.isFinite(size)) return false
    stroke.matrix.compose(center, this.rotation, this.scale.multiplyScalar(size))
    stroke.matrixWorldNeedsUpdate = true
    return true
  }

  /** The hand box turns with the wrist: X toward the fingers, Y from the joint's own frame. */
  private jointFrame(pose: Pose, joint: number): void {
    const origin = this.position(this.a, pose, joint)
    this.axisX.set(0, 0, 0)
    for (const child of this.children[joint]!) {
      this.axisX.add(this.position(this.b, pose, child)).sub(origin)
    }
    if (this.axisX.lengthSq() < 1e-12) {
      this.axisX.subVectors(origin, this.position(this.b, pose, this.skeleton.parents[joint]!))
    }
    if (this.axisX.lengthSq() < 1e-12) this.axisX.set(1, 0, 0)
    this.axisX.normalize()
    const o = joint * WORLD_STRIDE
    this.axisY.set(pose.world[o + 4]!, pose.world[o + 5]!, pose.world[o + 6]!)
    this.axisY.addScaledVector(this.axisX, -this.axisY.dot(this.axisX))
    if (this.axisY.lengthSq() < 1e-12) this.axisY.copy(this.up).cross(this.axisX)
    this.axisY.normalize()
    this.axisZ.crossVectors(this.axisX, this.axisY)
    this.basis.makeBasis(this.axisX, this.axisY, this.axisZ)
    this.rotation.setFromRotationMatrix(this.basis)
  }

  /** The sole lies flat on the ground under the foot and points to the toes. */
  private soleFrame(pose: Pose, joint: number, center: Vector3): number {
    const ankle = this.position(this.a, pose, joint)
    let length = 0
    let lowest = ankle.y
    this.axisX.set(0, 0, 0)
    for (const toe of this.descendants(joint)) {
      const at = this.position(this.b, pose, toe)
      lowest = Math.min(lowest, at.y)
      const reach = Math.hypot(at.x - ankle.x, at.z - ankle.z)
      if (reach > length) {
        length = reach
        this.axisX.set(at.x - ankle.x, 0, at.z - ankle.z)
      }
    }
    if (!(length > this.unit * 0.1)) {
      // No toe joints: point the sole where the knee faces.
      const knee = this.position(this.b, pose, this.skeleton.parents[joint]!)
      this.axisX.set(knee.x - ankle.x, 0, knee.z - ankle.z)
      length = this.unit * 0.6
    }
    if (this.axisX.lengthSq() < 1e-12) this.axisX.set(0, 0, 1)
    this.axisX.normalize()
    this.axisZ.crossVectors(this.axisX, this.up)
    this.basis.makeBasis(this.axisX, this.up, this.axisZ)
    this.rotation.setFromRotationMatrix(this.basis)
    center.y += lowest - ankle.y
    return length
  }

  private descendants(joint: number): number[] {
    const found: number[] = []
    const stack = [...this.children[joint]!]
    while (stack.length) {
      const next = stack.pop()!
      found.push(next)
      stack.push(...this.children[next]!)
    }
    return found
  }

  /** The hips ring spans the legs, the chest ring the shoulders, the head ring the skull. */
  private bodyRadius(pose: Pose, id: ControlId, center: Vector3): number {
    if (id === 'neck/head') return this.unit * 0.62
    // The chest ring reaches the limbs that hang from the chest, arms or front legs, and the
    // hips ring the rest.
    const { limbTips, parents } = this.skeleton
    const chest = this.controlJoint('spine/chest')
    let radius = 0
    for (let limb = 0; limb < limbTips.length; limb++) {
      const root = parents[parents[limbTips[limb]!]!]!
      let underChest = false
      for (let joint = root; joint >= 0 && !underChest; joint = parents[joint]!)
        underChest = joint === chest
      if (underChest !== (id === 'spine/chest')) continue
      if (root >= 0) radius = Math.max(radius, this.position(this.a, pose, root).distanceTo(center))
    }
    return radius > 0 ? radius * (id === 'spine/hips' ? 2.4 : 1.05) : this.unit * 0.8
  }

  pick(x: number, y: number, width: number, height: number, camera: Camera) {
    if (!this.group.visible) return null
    let hit: {
      ref: JointRef
      distance: number
      depth: number
      dot: true
      outOfReach: boolean
    } | null = null
    for (const { id, index, stroke, points, tether } of this.markers) {
      if (!stroke.visible) continue
      stroke.updateMatrixWorld()
      let distance = Infinity
      let depth = Infinity
      for (let i = 0; i < points.length; i += 6) {
        const a = this.a.fromArray(points, i).applyMatrix4(stroke.matrixWorld).project(camera)
        const b = this.b
          .fromArray(points, i + 3)
          .applyMatrix4(stroke.matrixWorld)
          .project(camera)
        if (a.z < -1 || a.z > 1 || b.z < -1 || b.z > 1) continue
        const d = segmentDistance(
          x,
          y,
          ((a.x + 1) * width) / 2,
          ((1 - a.y) * height) / 2,
          ((b.x + 1) * width) / 2,
          ((1 - b.y) * height) / 2,
        )
        if (d < distance) {
          distance = d
          depth = Math.min(a.z, b.z)
        }
      }
      const kind = controlKind(id)
      if (kind === 'target' || kind === 'bend') {
        // A hand, foot or pole is grabbed anywhere near its middle, not only on its outline.
        const c = this.a.setFromMatrixPosition(stroke.matrixWorld).project(camera)
        const d = Math.hypot(x - ((c.x + 1) * width) / 2, y - ((1 - c.y) * height) / 2)
        if (c.z >= -1 && c.z <= 1 && Math.max(0, d - HIT_TOLERANCE) < distance) {
          distance = Math.max(0, d - HIT_TOLERANCE)
          depth = c.z
        }
      } else if (kind === 'fk') {
        // A ring at the same joint as a hand or foot yields to it.
        distance += FK_PICK_BIAS
      }
      if (distance > HIT_TOLERANCE) continue
      if (hit && (distance > hit.distance || (distance === hit.distance && depth >= hit.depth)))
        continue
      hit = {
        ref: { characterId: this.characterId, joint: this.skeleton.controls[index]!, control: id },
        distance,
        depth,
        dot: true,
        outOfReach: Boolean(tether?.visible),
      }
    }
    return hit
  }

  dispose(): void {
    for (const geometry of this.geometries.values()) geometry.dispose()
    for (const { tether } of this.markers) tether?.geometry.dispose()
    this.sightline.geometry.dispose()
    this.sightline.material.dispose()
    for (const material of Object.values(this.materials)) material.dispose()
    this.tetherMaterial.dispose()
  }
}

function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const along = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0
  return Math.hypot(x - ax - along * dx, y - ay - along * dy)
}
