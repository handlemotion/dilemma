import CameraControls from 'camera-controls'
import {
  Box3,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { describe, expect, it } from 'vitest'
import {
  matchingView,
  metersPerPixel,
  VIEW_ANGLES,
  viewDirection,
  ViewCameras,
  visibleHalfHeight,
} from './views.ts'

CameraControls.install({
  THREE: { Vector2, Vector3, Vector4, Quaternion, Matrix4, Spherical, Box3, Sphere, Raycaster },
})

// camera-controls keeps a DOMRect of its element; tests run without a DOM.
globalThis.DOMRect ??= class {
  constructor(
    public x = 0,
    public y = 0,
    public width = 0,
    public height = 0,
  ) {}
} as unknown as typeof DOMRect

function setup() {
  const perspective = new PerspectiveCamera(30, 1.5, 0.01, 1000)
  const cameras = new ViewCameras(perspective)
  cameras.resize(1.5)
  const controls = new CameraControls(perspective)
  void controls.setLookAt(0, 1, 4, 0, 1, 0, false)
  controls.update(0)
  return { cameras, controls, perspective }
}

describe('named views', () => {
  it('looks at the front of a character from +Z and at its right from +X, as glTF faces +Z', () => {
    expect(viewDirection('front').toArray()).toEqual([0, 0, 1])
    expect(viewDirection('back').toArray()).toEqual([0, 0, -1])
    expect(viewDirection('right').toArray()).toEqual([1, 0, 0])
    expect(viewDirection('left').toArray()).toEqual([-1, 0, 0])
  })

  it('leans the top and bottom views a hair toward the front, so they keep a heading', () => {
    const top = viewDirection('top')
    expect(top.y).toBeCloseTo(1, 6)
    expect(top.z).toBeGreaterThan(0)
    expect(top.length()).toBeCloseTo(1, 12)
    expect(viewDirection('bottom').y).toBeCloseTo(-1, 6)
  })

  it('looks isometric from the front right, 35.26 degrees up, the same angle to every axis', () => {
    const iso = viewDirection('isometric')
    const up = (Math.asin(iso.y) * 180) / Math.PI
    expect(up).toBeCloseTo(35.264, 3)
    expect(iso.x).toBeCloseTo(iso.y, 12)
    expect(iso.z).toBeCloseTo(iso.y, 12)
  })

  it('names the view a direction matches, and none for a free angle', () => {
    for (const angle of VIEW_ANGLES) expect(matchingView(viewDirection(angle))).toBe(angle)
    expect(matchingView(new Vector3(0.3, 0.4, 0.8))).toBeNull()
  })
})

describe('switching projection', () => {
  it('keeps what sits at the target the same size, both ways', () => {
    const { cameras, controls } = setup()
    const before = visibleHalfHeight(cameras.current, controls.distance)
    expect(cameras.setProjection('orthographic', controls)).toBe(true)
    expect(cameras.projection).toBe('orthographic')
    expect(controls.camera).toBe(cameras.orthographic)
    controls.update(0)
    expect(visibleHalfHeight(cameras.current, controls.distance)).toBeCloseTo(before, 9)
    // Zoom in on the flat view, then go back: the perspective view comes in as close.
    void controls.zoomTo(2, false)
    controls.update(0)
    const zoomed = visibleHalfHeight(cameras.current, controls.distance)
    expect(zoomed).toBeCloseTo(before / 2, 9)
    expect(cameras.setProjection('perspective', controls)).toBe(true)
    controls.update(0)
    expect(controls.camera).toBe(cameras.perspective)
    expect(visibleHalfHeight(cameras.current, controls.distance)).toBeCloseTo(zoomed, 6)
    expect(cameras.perspective.zoom).toBe(1)
  })

  it('keeps where the camera is and which way it looks', () => {
    const { cameras, controls, perspective } = setup()
    const position = perspective.position.clone()
    cameras.setProjection('orthographic', controls)
    expect(cameras.orthographic.position.distanceTo(position)).toBeLessThan(1e-9)
    expect(cameras.orthographic.quaternion.angleTo(perspective.quaternion)).toBeLessThan(1e-9)
  })

  it('does nothing when the projection is already the one asked for', () => {
    const { cameras, controls } = setup()
    expect(cameras.setProjection('perspective', controls)).toBe(false)
    cameras.setProjection('orthographic', controls)
    expect(cameras.setProjection('orthographic', controls)).toBe(false)
  })

  it('keeps the flat view square to the window as it resizes', () => {
    const { cameras, controls } = setup()
    cameras.setProjection('orthographic', controls)
    cameras.resize(2)
    const { left, right, top, bottom } = cameras.orthographic
    expect((right - left) / (top - bottom)).toBeCloseTo(2, 12)
    expect(cameras.perspective.aspect).toBe(2)
  })

  it('measures a screen pixel the same way in either projection at the target', () => {
    const { cameras, controls } = setup()
    const perspective = metersPerPixel(cameras.current, controls.distance, 800)
    cameras.setProjection('orthographic', controls)
    controls.update(0)
    // The flat view's pixel doesn't depend on depth.
    expect(metersPerPixel(cameras.current, 0.5, 800)).toBeCloseTo(perspective, 9)
    expect(metersPerPixel(cameras.current, 50, 800)).toBeCloseTo(perspective, 9)
  })
})
