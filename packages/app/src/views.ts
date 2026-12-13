import type { Quat } from '@dilemma/core'
import type { Projection, ViewAngle } from '@dilemma/view'
import { useUi } from './ui-store.ts'

/** Turns the viewport to a named view; the viewport panel sets it while it is open. */
let turnViewport: (angle: ViewAngle) => void = () => {}

export function setViewTurner(turn: ((angle: ViewAngle) => void) | null): void {
  turnViewport = turn ?? (() => {})
}

export const VIEW_LABELS: Record<ViewAngle, string> = {
  front: 'Front',
  back: 'Back',
  right: 'Right',
  left: 'Left',
  top: 'Top',
  bottom: 'Bottom',
  isometric: 'Isometric',
}

/**
 * Number-pad keys for the named views, as in Blender: 1 front, 3 right, 7 top, and with Ctrl
 * (Cmd on a Mac) the opposite side. 5 switches between perspective and orthographic.
 */
const VIEW_KEYS: readonly { code: string; opposite: boolean; angle: ViewAngle }[] = [
  { code: 'Numpad1', opposite: false, angle: 'front' },
  { code: 'Numpad1', opposite: true, angle: 'back' },
  { code: 'Numpad3', opposite: false, angle: 'right' },
  { code: 'Numpad3', opposite: true, angle: 'left' },
  { code: 'Numpad7', opposite: false, angle: 'top' },
  { code: 'Numpad7', opposite: true, angle: 'bottom' },
]
const PROJECTION_KEY = 'Numpad5'

/** The shortcut for a named view, for menus and tooltips. */
export function viewShortcut(angle: ViewAngle, command: string): string | undefined {
  const key = VIEW_KEYS.find((entry) => entry.angle === angle)
  if (!key) return undefined
  const digit = key.code.slice(-1)
  return key.opposite ? `${command}Num ${digit}` : `Num ${digit}`
}

export const PROJECTION_SHORTCUT = 'Num 5'

/**
 * Look from a named view. The side, top and bottom views and isometric look flat
 * (orthographic); turning the view afterwards goes back to perspective, unless orthographic
 * was already chosen.
 */
export function lookFromView(angle: ViewAngle): void {
  const ui = useUi.getState()
  const { projection, projectionAuto } = ui.viewportSettings
  ui.setViewportSettings({
    viewCamera: null,
    viewAngle: angle,
    projection: 'orthographic',
    projectionAuto: projection === 'perspective' || projectionAuto,
  })
  turnViewport(angle)
}

export function setProjection(projection: Projection): void {
  useUi.getState().setViewportSettings({ projection, projectionAuto: false })
}

export function toggleProjection(): void {
  const { projection } = useUi.getState().viewportSettings
  setProjection(projection === 'perspective' ? 'orthographic' : 'perspective')
}

/** The view was turned by hand: it no longer looks from a named view. */
export function leaveNamedView(): void {
  const ui = useUi.getState()
  const { viewAngle, projectionAuto } = ui.viewportSettings
  if (viewAngle === null && !projectionAuto) return
  ui.setViewportSettings({
    viewAngle: null,
    ...(projectionAuto ? { projection: 'perspective', projectionAuto: false } : {}),
  })
}

/** Handle a number-pad view key. Returns whether it was one. */
export function handleViewKey(event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey) return false
  const opposite = event.metaKey || event.ctrlKey
  if (event.code === PROJECTION_KEY && !opposite) {
    if (!event.repeat) toggleProjection()
    return true
  }
  const key = VIEW_KEYS.find((entry) => entry.code === event.code && entry.opposite === opposite)
  if (!key) return false
  if (!event.repeat) lookFromView(key.angle)
  return true
}

/** Isometric on, or off back to a free perspective view from where it looks now. */
export function toggleIsometric(): void {
  const { viewAngle } = useUi.getState().viewportSettings
  if (viewAngle !== 'isometric') {
    lookFromView('isometric')
    return
  }
  useUi.getState().setViewportSettings({
    viewAngle: null,
    projection: 'perspective',
    projectionAuto: false,
  })
}

type RotationListener = (rotation: Quat) => void
const rotationListeners = new Set<RotationListener>()
let lastRotation: Quat = [0, 0, 0, 1]

/**
 * The view camera's world rotation, as the viewport reports it each time it turns. The view
 * cube follows it outside React, so turning the view re-renders nothing.
 */
export function reportViewRotation(rotation: Quat): void {
  lastRotation = rotation
  for (const listener of rotationListeners) listener(rotation)
}

export function onViewRotation(listener: RotationListener): () => void {
  rotationListeners.add(listener)
  listener(lastRotation)
  return () => rotationListeners.delete(listener)
}

/**
 * The cube's CSS transform for a camera's world rotation: the world as the camera sees it,
 * the inverse rotation, with Y flipped into CSS's downward axis.
 */
export function cubeTransform([x, y, z, w]: Quat): string {
  // The rotation matrix of the inverse, -x -y -z w, row by row.
  const [a, b, c] = [-x, -y, -z]
  const r = [
    [1 - 2 * (b * b + c * c), 2 * (a * b - c * w), 2 * (a * c + b * w)],
    [2 * (a * b + c * w), 1 - 2 * (a * a + c * c), 2 * (b * c - a * w)],
    [2 * (a * c - b * w), 2 * (b * c + a * w), 1 - 2 * (a * a + b * b)],
  ]
  const flip = [1, -1, 1]
  const m = (row: number, column: number) => flip[row]! * flip[column]! * r[row]![column]!
  // matrix3d lists columns.
  const columns = [0, 1, 2].flatMap((column) => [m(0, column), m(1, column), m(2, column), 0])
  return `matrix3d(${[...columns, 0, 0, 0, 1].map((v) => +v.toFixed(6)).join(',')})`
}
