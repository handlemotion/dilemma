// Named views (front, side, top, isometric) and the switch between a perspective and an
// orthographic camera. The controls (camera-controls) take either camera; this keeps the
// two in step so a switch leaves what sits at the target the same size on screen.
import type CameraControls from 'camera-controls'
import { MathUtils, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'

export const VIEW_ANGLES = ['front', 'back', 'right', 'left', 'top', 'bottom', 'isometric'] as const
export type ViewAngle = (typeof VIEW_ANGLES)[number]

export const PROJECTIONS = ['perspective', 'orthographic'] as const
export type Projection = (typeof PROJECTIONS)[number]

const ISO = 1 / Math.sqrt(3)

/**
 * From the target toward the camera, per view. Characters face +Z (glTF), so the front view
 * looks from +Z and the right view from +X, as in Maya and Blender. Isometric looks down the
 * cube diagonal from the front right, about 35.26 degrees above the ground.
 */
const DIRECTIONS: Record<ViewAngle, readonly [number, number, number]> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  isometric: [ISO, ISO, ISO],
}

/**
 * How far a straight up or down view leans toward the front, in radians. The controls keep
 * the camera upright about Y, so a view straight down the axis has no heading; this lean
 * gives it one, with the character's front toward the bottom of the screen from the top.
 */
const AXIS_LEAN = 1e-4

/** A unit vector from the target toward the camera for `angle`. */
export function viewDirection(angle: ViewAngle, out = new Vector3()): Vector3 {
  out.set(...DIRECTIONS[angle])
  if (angle === 'top' || angle === 'bottom') out.z += AXIS_LEAN
  return out.normalize()
}

/** The named view the camera looks from, within `tolerance` radians, or null. */
export function matchingView(direction: Vector3, tolerance = 1e-3): ViewAngle | null {
  const unit = direction.clone().normalize()
  const probe = new Vector3()
  for (const angle of VIEW_ANGLES) {
    if (unit.angleTo(viewDirection(angle, probe)) <= tolerance) return angle
  }
  return null
}

/** Meters one screen pixel covers at `depth` meters in front of the camera. */
export function metersPerPixel(
  camera: PerspectiveCamera | OrthographicCamera,
  depth: number,
  viewportHeight: number,
): number {
  const height = Math.max(1, viewportHeight)
  if (camera instanceof OrthographicCamera)
    return (camera.top - camera.bottom) / camera.zoom / height
  const slope = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2)
  return (2 * slope * Math.max(depth, 0)) / height
}

/** Half the height of the view, in meters, at `distance` in front of the camera. */
export function visibleHalfHeight(
  camera: PerspectiveCamera | OrthographicCamera,
  distance: number,
): number {
  if (camera instanceof OrthographicCamera) return camera.top / camera.zoom
  return distance * Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2)
}

/**
 * The free view's two cameras. The orthographic one sees from well behind itself, so
 * nothing near the camera is clipped however close the view has been zoomed.
 */
export class ViewCameras {
  readonly orthographic = new OrthographicCamera(-1, 1, 1, -1, -500, 1000)
  private halfHeight = 1
  private aspect = 1

  current: PerspectiveCamera | OrthographicCamera

  constructor(readonly perspective: PerspectiveCamera) {
    this.current = perspective
    this.orthographic.position.copy(perspective.position)
    this.orthographic.quaternion.copy(perspective.quaternion)
  }

  get projection(): Projection {
    return this.current instanceof OrthographicCamera ? 'orthographic' : 'perspective'
  }

  resize(aspect: number): void {
    this.aspect = aspect
    this.perspective.aspect = aspect
    this.perspective.updateProjectionMatrix()
    this.shapeOrthographic()
  }

  /**
   * Look through the camera for `projection`. What sits at the controls' target stays the
   * same size on screen. Returns whether the camera changed.
   */
  setProjection(projection: Projection, controls: CameraControls): boolean {
    if (projection === this.projection) return false
    const distance = controls.distance
    const halfHeight = visibleHalfHeight(this.current, distance)
    const from = this.current
    if (projection === 'orthographic') {
      this.halfHeight = halfHeight
      this.shapeOrthographic()
      this.current = this.orthographic
    } else {
      this.current = this.perspective
    }
    this.current.position.copy(from.position)
    this.current.quaternion.copy(from.quaternion)
    this.current.zoom = 1
    this.current.updateProjectionMatrix()
    this.current.updateMatrixWorld()
    controls.camera = this.current
    void controls.zoomTo(1, false)
    if (projection === 'perspective') {
      const slope = Math.tan(MathUtils.degToRad(this.perspective.getEffectiveFOV()) / 2)
      void controls.dollyTo(halfHeight / slope, false)
    }
    return true
  }

  private shapeOrthographic(): void {
    const camera = this.orthographic
    camera.top = this.halfHeight
    camera.bottom = -this.halfHeight
    camera.right = this.halfHeight * this.aspect
    camera.left = -this.halfHeight * this.aspect
    camera.updateProjectionMatrix()
  }
}
