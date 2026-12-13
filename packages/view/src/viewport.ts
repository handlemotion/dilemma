import {
  colliderShape,
  controlKind,
  isCamera,
  isAuthoredSkeleton,
  selectedControl,
  sceneClip,
  type Character,
  type ControlId,
  type Clip,
  type EditorState,
  type JointRef,
  type PoseKey,
  type Quat,
  type Vec3,
} from '@dilemma/core'
import {
  collide,
  compileClip,
  compileCollisions,
  compilePosePreview,
  compileSkeleton,
  controlIndex,
  createPose,
  placeOnParent,
  solvePose,
  WORLD_STRIDE,
  type CompiledClip,
  type CompiledCollision,
  type CompiledSkeleton,
  type Collider,
  type Pose,
  type PosePreview,
} from '@dilemma/solve'
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Quaternion,
  Mesh,
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Light,
  Spherical,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Sphere,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { JointOverlay } from './joints.ts'
import {
  MotionPaths,
  type MotionPathData,
  type MotionPathHit,
  type MotionPathTarget,
} from './motion-path.ts'
import { OnionSkins, type OnionSkin } from './onion-skin.ts'
import { MeshPicker } from './picking.ts'
import { PoseControls } from './pose-controls.ts'
import { SELECTION_COLOR, SelectionOutline } from './selection-outline.ts'
import { framingSphere, Rig, type NavigationPreferences } from './rig.ts'
import { TransformGizmo, type TransformEvents, type TransformMode } from './transform-gizmo.ts'
import { TranslateDrag } from './translate-drag.ts'
import { viewDirection, ViewCameras, type Projection, type ViewAngle } from './views.ts'

/** Render resources for one character: its scene and one object per joint, in joint order. */
export interface ViewCharacter {
  root: Object3D
  bones: Object3D[]
}

export interface ViewportEvents extends TransformEvents {
  /** A joint pick in the viewport. `null` means empty space. */
  pick(joint: JointRef | null, additive: boolean): void
  pickBox(joints: JointRef[], additive: boolean): void
  marquee(rect: ViewportMarquee | null): void
  /** A click on a motion path key or handle, without a drag. */
  pathClick(target: MotionPathTarget): void
  pathDragStart(target: MotionPathTarget): void
  /**
   * How far, in world meters, the dragged key or handle has moved from where the drag began.
   * `free` breaks a key's handles apart (Alt).
   */
  pathDrag(delta: [number, number, number], free: boolean): void
  pathDragEnd(commit: boolean): void
  /** The view moved the camera it looks through. The camera's joint is a root, so this is its local transform. */
  cameraMove(characterId: string, translation: Vec3, rotation: Quat, frame: number): void
  /** The view started moving the camera it looks through; playback should stop here. */
  cameraMoveStart(characterId: string): void
  /** A drag started turning the free view, so it no longer looks from a named view. */
  viewTurn(): void
  /** The camera the view draws from turned to this world rotation, for a view cube to follow. */
  viewRotate(rotation: Quat): void
}

export interface ViewportMarquee {
  x: number
  y: number
  width: number
  height: number
}

export interface RigSetupPreview {
  characterId: string
  overview: boolean
  focusHeight: number | null
  focusJoints: readonly number[]
  highlightedJoints: readonly number[]
  picking: boolean
}

export interface RigSetupSpace {
  right: number
  bottom: number
}

export interface ViewportDisplay {
  cameraLocked: boolean
  /** The scene camera the viewport looks through, or null for the free perspective view. */
  viewCamera: string | null
  /** How the free view projects. Looking through a scene camera is always perspective. */
  projection: Projection
  floorGrid: boolean
  shading: 'materials' | 'clay' | 'wireframe'
  skeletonInPose: boolean
}

interface SelectionPointer {
  id: number
  x: number
  y: number
  additive: boolean
  hit: JointRef | null
  direct: boolean
  dragging: boolean
}

interface PathPointer {
  id: number
  x: number
  y: number
  hit: MotionPathHit
  drag: TranslateDrag
  started: boolean
}

/** The camera the shot is seen through while the viewport works around it. */
interface CameraInset {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D | null
  camera: PerspectiveCamera
  home: { position: Vector3; target: Vector3 }
  frustum: LineSegments
}

interface SkeletonHit {
  ref: JointRef
  distance: number
  depth: number
  dot: boolean
}

export interface TransformPreview {
  joint: JointRef
  key: PoseKey
}

interface Entry {
  character: Character
  assets: ViewCharacter
  clip: CompiledClip | null
  skeleton: CompiledSkeleton
  pose: Pose
  overlay: JointOverlay
  picker: MeshPicker
  controls: PoseControls
  /** A camera, drawn as the lines of its view cone. */
  frustum: LineSegments | null
  /** Solved off the playhead, where a prop it dropped stays. */
  dropPose: Pose | null
  /** What keeps its parts out of the ground and other objects, applied after the solve. */
  collisions: readonly CompiledCollision[]
  /** Its shape as others collide with it, for a cube or a sphere. */
  collider: Collider | null
}

const PICK_RADIUS_PX = 12
/** Find frames a lone joint this far around it, in meters, so its neighbours show too. */
const JOINT_FRAME_RADIUS = 0.6
/** Room Find leaves around what it frames, so nothing touches the viewport's edges. */
const FIND_MARGIN = 1.3
const BONE_RADIUS_PX = 6
const DRAG_THRESHOLD_PX = 4
const RIG_OVERVIEW_TURN = Math.PI / 12
/** The vertical field of view of the free view and of every scene camera, in degrees. */
const FIELD_OF_VIEW = 35
/** How long the view rests before its move is written to the camera it looks through. */
const PILOT_SETTLE_MS = 200
/** How far out a camera's drawn frustum reaches, in meters, and its width over height. */
const FRUSTUM_DEPTH = 0.8
const FRUSTUM_ASPECT = 16 / 9

/**
 * Draws the solved pose of the current editor state and turns clicks into
 * events. Holds render caches only; the editor state is always passed in.
 */
export class Viewport {
  readonly stats = { fps: 0, frameMs: 0 }
  private renderer: WebGLRenderer
  private scene = new Scene()
  private props = new Group()
  private propGeometry = new BoxGeometry(0.075, 0.11, 0.075)
  private propMaterial = new MeshStandardMaterial({ color: '#d0985b', roughness: 0.75 })
  private propClip: Clip | null = null
  private cameras = new ViewCameras(new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.01, 1000))
  private projection: Projection = 'perspective'
  private frustumGeometry = cameraLines()
  private frustumMaterial = new LineBasicMaterial({
    color: '#c3c7d0',
    transparent: true,
    opacity: 0.8,
  })
  private frustumSelected = new LineBasicMaterial({ color: SELECTION_COLOR })
  private viewCameraId: string | null = null
  /** The camera looked through right now: the one asked for, while it exists and no rig setup is open. */
  private viewing: string | null = null
  private perspectiveView: { position: Vector3; target: Vector3 } | null = null
  /** A move of the view, while looking through a camera, that the camera hasn't taken yet. */
  private pilot: { last: number; position: Vector3; rotation: Quaternion; frame: number } | null =
    null
  private viewMatrix = new Matrix4()
  private viewScale = new Vector3()
  private grid = new GridHelper(10, 20, '#595a60', '#44454a')
  private motionPaths: MotionPaths
  private onionSkins = new OnionSkins()
  private onionData: readonly OnionSkin[] = []
  private pathPointer: PathPointer | null = null
  private inset: CameraInset | null = null
  private outline = new SelectionOutline()
  private clay = new MeshStandardMaterial({ color: '#a9aeb8', roughness: 0.8 })
  private wireframe = new MeshBasicMaterial({ color: '#a7acb5', wireframe: true })
  private rig: Rig
  private gizmo: TransformGizmo
  private transformMode: TransformMode = 'rotate'
  private skeletonInPose = false
  private setupPreview: RigSetupPreview | null = null
  private setupSpace: RigSetupSpace | null = null
  private setupCamera: { position: Vector3; target: Vector3 } | null = null
  private cameraLocked = false
  private locked: ReadonlySet<string> = new Set()
  private transformPreviews = new Map<string, PosePreview>()
  private last = performance.now()
  private entries = new Map<string, Entry>()
  private assets: ReadonlyMap<string, ViewCharacter> = new Map()
  /** Compiled clips, with the control layout they were indexed against. A refit rig gets a new one. */
  private clips = new WeakMap<
    Clip,
    {
      layout: readonly ControlId[]
      compiled: CompiledClip
      collisions: readonly CompiledCollision[]
    }
  >()
  /** The frame `solveFrame` is on, where a prop's parent is already solved. */
  private solving = 0
  private state: EditorState | null = null
  /** The pending frame; 0 while the view is still and nothing is drawn. */
  private raf = 0
  private input: AbortController = new AbortController()
  private resize: ResizeObserver
  private selectionPointer: SelectionPointer | null = null
  private frameTimes: number[] = []

  constructor(
    private canvas: HTMLCanvasElement,
    background: string,
    private events: ViewportEvents,
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.motionPaths = new MotionPaths(this.renderer.getPixelRatio())
    this.scene.background = new Color(background)
    this.scene.add(new HemisphereLight('#ffffff', '#404040', 1.6))
    const key = new DirectionalLight('#ffffff', 2)
    key.position.set(3, 6, 4)
    this.scene.add(key)
    this.grid.material.allowOverride = false
    this.scene.add(this.grid, this.motionPaths.group, this.onionSkins.group, this.props)

    this.frustumMaterial.allowOverride = false
    this.frustumSelected.allowOverride = false
    this.rig = new Rig(
      this.camera,
      canvas,
      () => this.selectionCenter(),
      () => this.beginPilot(),
    )
    this.rig.onTurn = () => events.viewTurn()
    this.gizmo = new TransformGizmo(this.scene, this.camera, canvas, events)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('lostpointercapture', this.onPointerCancel)
    this.resize = new ResizeObserver(() => this.onResize())
    this.resize.observe(canvas)
    // Draw only when something changes. Input reaches the camera controls and the gizmo's
    // hover from these events; everything else arrives through the public methods.
    const around = canvas.parentElement ?? canvas
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel'] as const) {
      around.addEventListener(type, this.invalidate, {
        capture: true,
        passive: true,
        signal: this.input.signal,
      })
    }
    canvas.addEventListener('webglcontextrestored', this.invalidate, { signal: this.input.signal })
    this.onResize()
  }

  /** Draw a frame soon. Calls before that frame share it. Waking from idle restarts the clock. */
  readonly invalidate = (): void => {
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.input.abort()
    this.resize.disconnect()
    this.rig.dispose()
    this.gizmo.dispose()
    this.outline.dispose()
    this.cancelSelection()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('lostpointercapture', this.onPointerCancel)
    for (const entry of this.entries.values()) this.remove(entry)
    this.setCameraInset(null)
    this.grid.dispose()
    this.motionPaths.dispose()
    this.onionSkins.dispose()
    this.propGeometry.dispose()
    this.propMaterial.dispose()
    this.frustumGeometry.dispose()
    this.frustumMaterial.dispose()
    this.frustumSelected.dispose()
    this.clay.dispose()
    this.wireframe.dispose()
    this.renderer.dispose()
  }

  setNavigation(preferences: NavigationPreferences): void {
    this.invalidate()
    this.rig.setPreferences(preferences)
  }

  setDisplay({
    cameraLocked,
    floorGrid,
    shading,
    skeletonInPose,
    viewCamera,
    projection,
  }: ViewportDisplay): void {
    this.invalidate()
    this.projection = projection
    this.skeletonInPose = skeletonInPose
    const lockChanged = cameraLocked !== this.cameraLocked
    this.cameraLocked = cameraLocked
    this.viewCameraId = viewCamera
    this.syncViewCamera()
    this.applyProjection()
    this.applyRigLock()
    if (lockChanged && this.setupPreview && this.setupSpace) this.frameRigSetup()
    this.grid.visible = floorGrid
    this.scene.overrideMaterial =
      shading === 'clay' ? this.clay : shading === 'wireframe' ? this.wireframe : null
  }

  /** Objects that stay drawn but can't be picked, posed or marquee-selected in the viewport. */
  setLocked(ids: ReadonlySet<string>): void {
    this.invalidate()
    this.locked = ids
    this.applyRigLock()
    if (this.state) this.paintSelection(this.state)
  }

  setAssets(assets: ReadonlyMap<string, ViewCharacter>): void {
    this.invalidate()
    this.assets = assets
    if (this.state) this.sync(this.state)
  }

  setMotionPaths(paths: readonly MotionPathData[]): void {
    this.invalidate()
    this.motionPaths.setData(paths)
  }

  /** Draw these solved poses as ghosts of their characters' meshes. An empty list clears them. */
  setOnionSkins(skins: readonly OnionSkin[]): void {
    this.invalidate()
    this.onionData = skins
    this.placeOnionSkins()
  }

  private placeOnionSkins(): void {
    this.onionSkins.set(this.onionData, (id) => {
      const entry = this.entries.get(id)
      return entry && !entry.character.hidden && id !== this.viewing ? entry.assets : undefined
    })
  }

  /**
   * Show the shot through its camera in `canvas`, a small window over the viewport, while the
   * viewport pulls back to work on the motion around it. The shot's camera is the view the
   * viewport had when the inset opened, and the viewport returns to it when the inset closes.
   */
  setCameraInset(canvas: HTMLCanvasElement | null): void {
    this.invalidate()
    const controls = this.rig.controls
    if (canvas && this.inset) {
      if (this.inset.canvas !== canvas) {
        this.inset.canvas = canvas
        this.inset.context = canvas.getContext('2d')
      }
      return
    }
    if (canvas) {
      this.cancelTransform('camera inset opened')
      // The inset takes the shot from this view; the work view around it is the free one.
      this.syncViewCamera(null)
      this.applyProjection('perspective')
      const position = controls.getPosition(new Vector3())
      const target = controls.getTarget(new Vector3())
      const { perspective } = this.cameras
      const camera = new PerspectiveCamera(
        perspective.fov,
        16 / 9,
        perspective.near,
        perspective.far,
      )
      camera.position.copy(this.camera.position)
      camera.quaternion.copy(this.camera.quaternion)
      camera.updateMatrixWorld()
      const distance = Math.max(position.distanceTo(target), 0.1)
      const frustum = cameraFrustum(camera, distance * 0.16)
      this.scene.add(frustum)
      this.inset = {
        canvas,
        context: canvas.getContext('2d'),
        camera,
        home: { position, target },
        frustum,
      }
      this.rig.setLocked(false)
      // Step back and up, and round to the side, so the shot's camera and the path both show.
      const view = new Spherical().setFromVector3(position.clone().sub(target))
      view.phi = Math.max(0.3, view.phi - 0.42)
      view.theta += 0.62
      view.radius = distance * 2.4
      const next = new Vector3().setFromSpherical(view).add(target)
      void controls.setLookAt(
        next.x,
        next.y,
        next.z,
        target.x,
        target.y,
        target.z,
        this.animateCamera,
      )
      return
    }
    const inset = this.inset
    if (!inset) return
    this.inset = null
    this.applyProjection()
    this.scene.remove(inset.frustum)
    inset.frustum.geometry.dispose()
    ;(inset.frustum.material as LineBasicMaterial).dispose()
    this.applyRigLock()
    const { position, target } = inset.home
    void controls.setLookAt(
      position.x,
      position.y,
      position.z,
      target.x,
      target.y,
      target.z,
      this.animateCamera,
    )
    this.syncViewCamera()
  }

  /** Stop a motion path drag, keeping what moved unless `commit` is false. */
  cancelPathDrag(commit = false): boolean {
    this.invalidate()
    const pointer = this.pathPointer
    if (!pointer) return false
    this.pathPointer = null
    this.motionPaths.setHighlight(null, null)
    if (this.canvas.hasPointerCapture(pointer.id)) this.canvas.releasePointerCapture(pointer.id)
    if (pointer.started) this.events.pathDragEnd(commit)
    return true
  }

  setState(state: EditorState, autoFrame = true): void {
    this.invalidate()
    const previous = this.state
    this.state = state
    if (!previous || previous.doc !== state.doc) this.sync(state, autoFrame)
    const clip = state.doc.clips.find(({ id }) => id === state.playhead.clipId) ?? null
    if (
      state.doc !== previous?.doc ||
      state.sceneClips !== previous?.sceneClips ||
      state.playhead.clipId !== previous?.playhead.clipId
    ) {
      for (const entry of this.entries.values()) {
        const take =
          clip?.characterId === entry.character.id ? clip : sceneClip(state, entry.character.id)
        this.useTake(entry, take)
      }
    }
    if (clip !== this.propClip) {
      this.propClip = clip
      this.props.clear()
      for (const { prop } of clip?.contacts ?? []) {
        if (!prop) continue
        const mesh = new Mesh(this.propGeometry, this.propMaterial)
        mesh.position.fromArray(prop.position)
        mesh.quaternion.fromArray(prop.rotation)
        this.props.add(mesh)
      }
    }
    if (!previous || previous.selection !== state.selection) {
      this.paintSelection(state)
      this.updateGizmo()
    }
  }

  setTransformMode(mode: TransformMode): void {
    this.invalidate()
    this.transformMode = mode
    this.gizmo.setMode(mode)
  }

  setRigSetupPreview(preview: RigSetupPreview | null): void {
    this.invalidate()
    const previous = this.setupPreview
    if (Boolean(preview) !== Boolean(previous)) {
      this.cancelTransform('rig setup changed')
      this.cancelSelection()
    }
    this.setupPreview = preview
    if (preview) this.syncViewCamera()
    if (preview && !previous) this.applyProjection()
    if (Boolean(preview) !== Boolean(previous) && this.state) this.paintSelection(this.state)
    this.canvas.style.cursor = preview?.picking ? 'crosshair' : ''
    this.updateGizmo()
    const controls = this.rig.controls
    if (preview && !previous) {
      this.setupCamera = {
        position: controls.getPosition(new Vector3()),
        target: controls.getTarget(new Vector3()),
      }
    }
    if (!preview && this.setupCamera) {
      const { position, target } = this.setupCamera
      this.setupCamera = null
      this.setupSpace = null
      this.camera.clearViewOffset()
      if (!this.cameraLocked) {
        void controls.setLookAt(
          position.x,
          position.y,
          position.z,
          target.x,
          target.y,
          target.z,
          this.animateCamera,
        )
      }
    } else if (
      preview &&
      this.setupSpace &&
      (preview.characterId !== previous?.characterId ||
        preview.overview !== previous.overview ||
        preview.focusHeight !== previous.focusHeight)
    ) {
      this.frameRigSetup()
    }
    if (!preview) {
      this.syncViewCamera()
      this.applyProjection()
    }
  }

  setRigSetupSpace(space: RigSetupSpace): void {
    this.invalidate()
    if (space.right === this.setupSpace?.right && space.bottom === this.setupSpace.bottom) return
    const animate = this.setupSpace === null && this.animateCamera
    this.setupSpace = space
    this.frameRigSetup(animate)
  }

  private get animateCamera(): boolean {
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  private frameRigSetup(animate = this.animateCamera): void {
    const preview = this.setupPreview
    const space = this.setupSpace
    if (!preview || !space) return
    if (this.cameraLocked) {
      this.camera.clearViewOffset()
      return
    }
    const entry = this.entries.get(preview.characterId)
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (!entry || width === 0 || height === 0) return
    const right = Math.min(space.right, width * 0.75)
    const bottom = Math.min(space.bottom, height * 0.75)
    this.camera.setViewOffset(width, height, right / 2, bottom / 2, width, height)
    const bounds = new Box3().expandByObject(entry.assets.root)
    if (bounds.isEmpty()) {
      for (let joint = 0; joint < entry.skeleton.count; joint++) {
        bounds.expandByPoint(worldPosition(entry.pose, joint))
      }
    }
    if (bounds.isEmpty()) return
    const body = framingSphere([bounds.min, bounds.max])
    let sphere = body
    if (preview.focusHeight !== null) {
      const points = preview.focusJoints.map((joint) => worldPosition(entry.pose, joint))
      if (points.length === 0) {
        const center = bounds.getCenter(new Vector3())
        center.y = bounds.min.y + (bounds.max.y - bounds.min.y) * preview.focusHeight
        sphere = new Sphere(center, body.radius * 0.56)
      } else {
        sphere = framingSphere(points)
        sphere.radius = Math.max(sphere.radius * 1.25, body.radius * 0.27)
      }
    }
    const initialView = this.setupCamera
    const direction =
      preview.overview && initialView && this.animateCamera
        ? initialView.position
            .clone()
            .sub(initialView.target)
            .applyAxisAngle(this.camera.up, -RIG_OVERVIEW_TURN)
        : undefined
    this.rig.frameWithGuide(
      sphere,
      (width - right) / width,
      (height - bottom) / height,
      animate,
      direction,
    )
  }

  setTransformPreviews(previews: readonly TransformPreview[]): void {
    this.invalidate()
    this.transformPreviews.clear()
    for (const [id, entry] of this.entries) {
      const edits = previews
        .filter(({ joint }) => joint.characterId === id)
        .map(({ joint, key }) => ({ joint: joint.joint, key }))
      if (edits.length) this.transformPreviews.set(id, compilePosePreview(entry.skeleton, edits))
    }
  }

  cancelTransform(reason?: string): boolean {
    this.invalidate()
    const cancelled = this.gizmo.cancel(undefined, reason)
    if (cancelled) this.clearSelectionPointer()
    return cancelled
  }

  cancelSelection(): boolean {
    this.invalidate()
    const pointer = this.selectionPointer
    if (!pointer) return false
    this.clearSelectionPointer()
    if (this.canvas.hasPointerCapture(pointer.id)) this.canvas.releasePointerCapture(pointer.id)
    return true
  }

  /** Frame selected handles or joints, or fit the visible character meshes. */
  frameSelection(): void {
    this.invalidate()
    if (this.setupPreview) {
      this.frameRigSetup()
      return
    }
    const points: Vector3[] = []
    const selected = this.selectedJoints()
    if (!selected.length) {
      const bounds = this.objectBounds()
      if (!bounds.isEmpty()) points.push(bounds.min, bounds.max)
    }
    for (const ref of selected) {
      const entry = this.entries.get(ref.characterId)
      if (!entry) continue
      // A rigid object has one joint at its pivot: frame the object it moves instead.
      if (entry.skeleton.count === 1) {
        const bounds = new Box3().expandByObject(entry.assets.root, true)
        if (!bounds.isEmpty()) {
          points.push(bounds.min, bounds.max)
          continue
        }
      }
      const control = this.selectedPoseControl(entry)?.control
      points.push(
        control
          ? new Vector3().fromArray(
              entry.pose.controlPositions,
              controlIndex(entry.skeleton, control) * 3,
            )
          : worldPosition(entry.pose, ref.joint),
      )
    }
    if (points.length === 0) return
    const sphere =
      points.length === 1 ? new Sphere(points[0], JOINT_FRAME_RADIUS) : framingSphere(points)
    sphere.radius = Math.max(JOINT_FRAME_RADIUS, sphere.radius * FIND_MARGIN)
    // Through a camera, framing moves that camera.
    this.beginPilot()
    this.rig.frame(sphere)
  }

  /** Look at the same point from a named view: front, a side, top, bottom or isometric. */
  lookFrom(angle: ViewAngle): void {
    this.invalidate()
    if (this.viewing || this.setupPreview || this.inset) return
    this.rig.lookFrom(viewDirection(angle), this.animateCamera)
  }

  private get camera(): PerspectiveCamera | OrthographicCamera {
    return this.cameras.current
  }

  /**
   * Project the view as asked, unless it looks through a scene camera, frames a rig setup or
   * shows the camera inset: those are perspective.
   */
  private applyProjection(
    projection: Projection = this.viewing || this.setupPreview || this.inset
      ? 'perspective'
      : this.projection,
  ): void {
    if (!this.cameras.setProjection(projection, this.rig.controls)) return
    this.gizmo.setCamera(this.camera)
    this.invalidate()
  }

  /** Where the view is and which way it looks, for putting a new camera there. */
  viewTransform(): { translation: Vec3; rotation: Quat } {
    return {
      translation: this.camera.position.toArray(),
      rotation: this.camera.quaternion.toArray(),
    }
  }

  private sync(state: EditorState, autoFrame = true): void {
    for (const [id, entry] of this.entries) {
      const next = state.doc.characters.find((c) => c.id === id)
      if (
        !next ||
        next.skeleton !== entry.character.skeleton ||
        this.assets.get(id) !== entry.assets
      ) {
        this.remove(entry)
        this.entries.delete(id)
      } else if (next.rig !== entry.character.rig) {
        entry.character = next
        // The overlay holds this skeleton, so the refit lands in place, rig-derived fields and all.
        Object.assign(entry.skeleton, compileSkeleton(next.skeleton, next.rig))
        entry.pose = createPose(entry.skeleton)
        entry.dropPose = null
        if (entry.collider) entry.collider = { ...entry.collider, pose: entry.pose }
        // Chains add or drop rings, so the controls are drawn again from the new list.
        this.scene.remove(entry.controls.group)
        entry.controls.dispose()
        entry.controls = new PoseControls(id, entry.skeleton)
        this.scene.add(entry.controls.group)
      } else entry.character = next
    }
    const added: Entry[] = []
    for (const character of state.doc.characters) {
      if (this.entries.has(character.id)) continue
      const assets = this.assets.get(character.id)
      // Assets drawn for an earlier skeleton wait for the ones built for this one.
      if (!assets || assets.bones.length !== character.skeleton.joints.length) continue
      const skeleton = compileSkeleton(character.skeleton, character.rig)
      const pose = createPose(skeleton)
      solvePose(skeleton, null, 0, pose)
      const radius = jointRadius(pose, skeleton)
      const overlay = new JointOverlay(skeleton, radius)
      const controls = new PoseControls(character.id, skeleton)
      const frustum = isCamera(character)
        ? new LineSegments(this.frustumGeometry, this.frustumMaterial)
        : null
      if (frustum) {
        frustum.matrixAutoUpdate = false
        frustum.matrixWorldAutoUpdate = false
        this.scene.add(frustum)
      }
      for (const bone of assets.bones) {
        bone.matrixAutoUpdate = false
        bone.matrixWorldAutoUpdate = false
      }
      this.scene.add(assets.root, overlay.group, controls.group)
      // A camera is only lines: it shows it's picked by turning orange, not by an outline.
      if (!frustum) this.outline.add(assets.root, assets.bones)
      const picker = new MeshPicker(assets.root, assets.bones)
      const entry: Entry = {
        character,
        assets,
        skeleton,
        pose,
        overlay,
        picker,
        controls,
        frustum,
        clip: null,
        dropPose: null,
        collisions: [],
        collider: null,
      }
      const shape = colliderShape(character)
      if (shape) entry.collider = { shape, pose }
      this.useTake(entry, sceneClip(state, character.id))
      this.entries.set(character.id, entry)
      added.push(entry)
    }
    this.syncViewCamera()
    this.applyVisibility()
    this.placeOnionSkins()
    this.paintSelection(state)
    if (!autoFrame) return
    if (
      this.setupPreview &&
      added.some(({ character }) => character.id === this.setupPreview?.characterId)
    )
      this.frameRigSetup()
    else {
      // A camera added to an empty scene leaves the view where it is.
      const objects = [...this.entries.values()].filter(({ character }) => !isCamera(character))
      if (objects.length > 0 && objects.every((entry) => added.includes(entry)))
        this.frameSelection()
    }
  }

  private remove(entry: Entry): void {
    this.scene.remove(entry.assets.root, entry.overlay.group, entry.controls.group)
    if (entry.frustum) this.scene.remove(entry.frustum)
    if (!entry.frustum) this.outline.remove(entry.assets.root)
    entry.controls.dispose()
    entry.overlay.dispose()
    entry.picker.dispose()
  }

  private paintSelection(state: EditorState): void {
    for (const entry of this.entries.values()) {
      const set = new Set(
        state.selection.joints
          .filter((r) => r.characterId === entry.character.id)
          .map((r) => r.joint),
      )
      entry.overlay.setSelected(set)
      const control = this.selectedPoseControl(entry)?.control
      // A picked object outlines all of its skin, the way its joints would together.
      const whole = state.selection.objects.includes(entry.character.id)
      if (entry.frustum) {
        entry.frustum.material = whole || set.size ? this.frustumSelected : this.frustumMaterial
        continue
      }
      this.outline.select(
        entry.assets.root,
        this.setupPreview || entry.character.hidden || entry.character.id === this.viewing
          ? new Set()
          : whole
            ? new Set(entry.character.skeleton.joints.keys())
            : outlinedJoints(entry.skeleton, set, control),
      )
    }
  }

  private reported: Quat | null = null

  /** Tell the app when the camera has turned since it was last told. */
  private reportRotation(): void {
    const rotation = this.camera.quaternion.toArray() as Quat
    const last = this.reported
    if (last && rotation.every((value, axis) => Math.abs(value - last[axis]!) < 1e-6)) return
    this.reported = rotation
    this.events.viewRotate(rotation)
  }

  private tick = (now: number) => {
    this.raf = 0
    const start = performance.now()
    let moving = false
    this.syncViewCamera()
    // Through a camera the view follows the camera, until the hand moves it.
    const following = this.viewing !== null && !this.pilot
    if (!this.gizmo.dragging && !this.selectionPointer?.direct && !following) {
      moving = this.rig.update((start - this.last) / 1000)
      if (this.pilot) {
        if (moving || this.rig.active) this.pilot.last = start
        else if (start - this.pilot.last > PILOT_SETTLE_MS) this.commitPilot()
      }
    }
    this.camera.updateMatrixWorld()
    this.reportRotation()
    this.last = start
    this.solveAll()
    this.followViewCamera()
    this.showObjects(true)
    // Around the inset the work view shows paths alone, so the ghosts go with the objects.
    this.onionSkins.group.visible = !this.inset
    this.onionSkins.update()
    if (this.inset) {
      // The inset sees the shot; the work view around it shows the paths alone.
      this.renderInset(this.inset)
      this.showObjects(false)
    }
    this.renderer.render(this.scene, this.camera)
    if (!this.inset) this.outline.render(this.renderer, this.camera)
    this.stats.frameMs = performance.now() - start
    this.frameTimes.push(now)
    while (this.frameTimes.length > 0 && now - this.frameTimes[0]! > 1000) this.frameTimes.shift()
    this.stats.fps = this.frameTimes.length
    // Keep drawing while the camera eases or a drag is under way. A frame that continues an
    // animation keeps `last` at this frame's start, so the camera's step includes render time.
    // A move through a camera waits for the view to rest, so keep drawing until it's written.
    if (
      !this.raf &&
      (moving || this.rig.active || this.gizmo.dragging || this.selectionPointer || this.pilot)
    )
      this.raf = requestAnimationFrame(this.tick)
  }

  /**
   * Draw the scene at each frame from the current camera, centre-cropped to `width` by `height`,
   * without guides, gizmos or joint overlays. For filmstrips: the playhead's frame is drawn again
   * before returning, so the viewport never shows a still.
   */
  renderStills(frames: readonly number[], width: number, height: number): string[] {
    const still = document.createElement('canvas')
    still.width = width
    still.height = height
    const context = still.getContext('2d')
    const { width: sourceWidth, height: sourceHeight } = this.canvas
    if (!context || !frames.length || !sourceWidth || !sourceHeight) return []
    const aspect = width / height
    const cropWidth = Math.min(sourceWidth, sourceHeight * aspect)
    const cropHeight = cropWidth / aspect
    this.showObjects(true)
    const hidden = this.hideOverlays(true)
    const stills: string[] = []
    try {
      for (const frame of frames) {
        this.solveFrame(frame, false)
        this.followViewCamera()
        this.renderer.render(this.scene, this.camera)
        context.drawImage(
          this.canvas,
          (sourceWidth - cropWidth) / 2,
          (sourceHeight - cropHeight) / 2,
          cropWidth,
          cropHeight,
          0,
          0,
          width,
          height,
        )
        stills.push(still.toDataURL('image/jpeg', 0.8))
      }
    } finally {
      for (const child of hidden) child.visible = true
      this.solveAll()
      this.followViewCamera()
      this.renderer.render(this.scene, this.camera)
      this.outline.render(this.renderer, this.camera)
    }
    return stills
  }

  /** Show or hide every object's meshes, leaving hidden objects hidden. */
  private showObjects(shown: boolean): void {
    for (const entry of this.entries.values())
      entry.assets.root.visible = shown && !entry.character.hidden
  }

  /** Hide everything a final frame leaves out, returning what to show again. */
  private hideOverlays(grid: boolean): Object3D[] {
    const shown = new Set<Object3D>([this.props])
    if (grid) shown.add(this.grid)
    for (const entry of this.entries.values()) shown.add(entry.assets.root)
    const hidden: Object3D[] = []
    for (const child of this.scene.children) {
      if (!child.visible || shown.has(child) || child instanceof Light) continue
      child.visible = false
      hidden.push(child)
    }
    return hidden
  }

  /**
   * Draw the shot through its camera, with no guides or overlays, into the corner of the
   * drawing buffer, then copy it to the inset's canvas before the work view draws over it.
   */
  private renderInset(inset: CameraInset): void {
    const { canvas, context, camera } = inset
    const ratio = this.renderer.getPixelRatio()
    const cssWidth = canvas.clientWidth
    const cssHeight = canvas.clientHeight
    const width = Math.min(cssWidth, this.canvas.clientWidth)
    const height = Math.min(cssHeight, this.canvas.clientHeight)
    if (!context || width <= 0 || height <= 0) return
    const pixelWidth = Math.round(cssWidth * ratio)
    const pixelHeight = Math.round(cssHeight * ratio)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    if (camera.aspect !== width / height) {
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    const hidden = this.hideOverlays(false)
    try {
      this.renderer.setScissorTest(true)
      this.renderer.setScissor(0, 0, width, height)
      this.renderer.setViewport(0, 0, width, height)
      this.renderer.render(this.scene, camera)
      const sourceHeight = Math.round(height * ratio)
      context.drawImage(
        this.canvas,
        0,
        this.canvas.height - sourceHeight,
        Math.round(width * ratio),
        sourceHeight,
        0,
        0,
        canvas.width,
        canvas.height,
      )
    } finally {
      this.renderer.setScissorTest(false)
      this.renderer.setViewport(0, 0, this.canvas.clientWidth, this.canvas.clientHeight)
      for (const child of hidden) child.visible = true
    }
  }

  private placeBones(entry: Entry): void {
    const w = entry.pose.world
    entry.assets.bones.forEach((bone, i) => {
      bone.matrixWorld.fromArray(w, i * WORLD_STRIDE)
      bone.matrixWorldNeedsUpdate = false
    })
    entry.frustum?.matrixWorld.fromArray(w, 0)
  }

  private lookThrough(): Entry | null {
    if (!this.viewCameraId || this.setupPreview || this.inset) return null
    const entry = this.entries.get(this.viewCameraId)
    return entry && isCamera(entry.character) ? entry : null
  }

  /** Go into or out of a camera's view, keeping the free view to come back to. */
  private syncViewCamera(next = this.lookThrough()?.character.id ?? null): void {
    if (next === this.viewing) return
    if (this.pilot) this.commitPilot()
    // A scene camera is a lens: the view through it is perspective.
    if (next) this.applyProjection('perspective')
    const controls = this.rig.controls
    if (!this.viewing) {
      this.perspectiveView = {
        position: controls.getPosition(new Vector3()),
        target: controls.getTarget(new Vector3()),
      }
    } else if (!next && this.perspectiveView) {
      const { position: p, target: t } = this.perspectiveView
      this.perspectiveView = null
      void controls.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, false)
    }
    this.viewing = next
    this.applyProjection()
    this.invalidate()
    this.cancelTransform('view camera changed')
    this.applyRigLock()
    this.applyVisibility()
    if (this.state) this.paintSelection(this.state)
    this.updateGizmo()
  }

  /** Put the view where the camera it looks through is on this frame. */
  private followViewCamera(): void {
    const entry = this.viewing && !this.pilot ? this.entries.get(this.viewing) : undefined
    if (!entry) return
    this.viewMatrix.fromArray(entry.pose.world, 0)
    this.viewMatrix.decompose(this.camera.position, this.camera.quaternion, this.viewScale)
    this.camera.updateMatrixWorld()
  }

  /** The hand started moving the view. Through a camera, the camera goes with it. */
  private beginPilot(): void {
    if (!this.viewing) return
    this.invalidate()
    if (this.pilot) {
      this.pilot.last = performance.now()
      return
    }
    const position = this.camera.position.clone()
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
    const target = forward
      .clone()
      .multiplyScalar(this.focusDistance(position, forward))
      .add(position)
    // The controls turn about a point ahead of the camera and keep it upright.
    void this.rig.controls.setLookAt(
      position.x,
      position.y,
      position.z,
      target.x,
      target.y,
      target.z,
      false,
    )
    this.pilot = {
      last: performance.now(),
      position,
      rotation: this.camera.quaternion.clone(),
      frame: this.state?.playhead.frame ?? 0,
    }
    this.events.cameraMoveStart(this.viewing)
  }

  private commitPilot(): void {
    const pilot = this.pilot
    const id = this.viewing
    this.pilot = null
    if (!pilot || !id) return
    const { position, quaternion } = this.camera
    if (
      position.distanceToSquared(pilot.position) < 1e-12 &&
      1 - Math.abs(quaternion.dot(pilot.rotation)) < 1e-12
    )
      return
    this.events.cameraMove(id, position.toArray(), quaternion.toArray(), pilot.frame)
  }

  /** How far ahead of a camera to turn about: as far as the middle of what's in the scene. */
  private focusDistance(position: Vector3, forward: Vector3): number {
    const bounds = new Box3()
    for (const { character, assets } of this.entries.values()) {
      if (!isCamera(character) && !character.hidden) bounds.expandByObject(assets.root)
    }
    const along = bounds.isEmpty() ? 5 : bounds.getCenter(new Vector3()).sub(position).dot(forward)
    return MathUtils.clamp(along, 1, 50)
  }

  /** Locking holds the shot's camera; around an inset, the work view stays free. */
  private applyRigLock(): void {
    this.rig.setLocked(
      (this.cameraLocked && !this.inset) ||
        (this.viewing !== null && this.locked.has(this.viewing)),
    )
  }

  private applyVisibility(): void {
    for (const entry of this.entries.values()) {
      const shown = !entry.character.hidden && entry.character.id !== this.viewing
      entry.assets.root.visible = shown
      if (entry.frustum) entry.frustum.visible = shown
    }
  }

  /**
   * Solve every object at `frame`, the props that ride on others after them. Collisions apply
   * once everything is placed, so fingers wrap a prop riding on their hand; props then ride on
   * the collided joints, and their own collisions apply last.
   */
  private solveFrame(frame: number, previews: boolean): void {
    this.solving = frame
    for (const riders of [false, true]) {
      for (const entry of this.entries.values()) {
        if (Boolean(entry.clip?.parents) !== riders) continue
        const preview = previews ? this.transformPreviews.get(entry.character.id) : undefined
        solvePose(entry.skeleton, entry.clip, frame, entry.pose, preview)
        if (riders)
          placeOnParent(entry.skeleton, entry.clip, frame, entry.pose, this.parentPose, preview)
      }
    }
    let collided = false
    for (const entry of this.entries.values()) {
      if (entry.clip?.parents || !entry.collisions.length) continue
      if (collide(entry.skeleton, entry.collisions, frame, entry.pose, this.colliderPose))
        collided = true
    }
    for (const entry of this.entries.values()) {
      if (!entry.clip?.parents) continue
      if (collided) {
        const preview = previews ? this.transformPreviews.get(entry.character.id) : undefined
        placeOnParent(entry.skeleton, entry.clip, frame, entry.pose, this.parentPose, preview)
      }
      if (entry.collisions.length)
        collide(entry.skeleton, entry.collisions, frame, entry.pose, this.colliderPose)
    }
    for (const entry of this.entries.values()) this.placeBones(entry)
  }

  /** A target object's shape and its pose at the frame being solved. */
  private colliderPose = (id: string): Collider | null => {
    const entry = this.entries.get(id)
    return entry?.collider ?? null
  }

  private parentPose = (id: string, frame: number): Pose | null => {
    const entry = this.entries.get(id)
    if (!entry) return null
    if (frame === this.solving) return entry.pose
    entry.dropPose ??= createPose(entry.skeleton)
    solvePose(entry.skeleton, entry.clip, frame, entry.dropPose)
    return entry.dropPose
  }

  private solveAll(): void {
    this.solveFrame(this.state?.playhead.frame ?? 0, true)
    for (const entry of this.entries.values()) {
      const preview =
        this.setupPreview?.characterId === entry.character.id ? this.setupPreview : null
      entry.overlay.update(
        entry.pose,
        this.showJointOverlay(entry) && this.interactive(entry) && !this.inset,
        preview?.highlightedJoints,
        this.camera,
        this.canvas.clientHeight,
      )
      entry.controls.update(
        entry.pose,
        !this.setupPreview && this.interactive(entry) && !this.inset,
        this.selectedPoseControl(entry)?.control,
        this.camera,
        this.canvas.clientHeight,
      )
    }
    this.updateGizmo()
  }

  private updateGizmo(): void {
    const selected = this.state?.selection.joints
    const joint = !this.setupPreview && selected?.length === 1 ? selected[0]! : null
    const found = joint ? this.entries.get(joint.characterId) : undefined
    const entry = found && this.interactive(found) ? found : undefined
    this.gizmo.update(
      entry && joint
        ? (this.selectedPoseControl(entry) ?? {
            characterId: joint.characterId,
            joint: joint.joint,
          })
        : null,
      entry?.pose,
      entry?.skeleton,
      entry?.character.rig?.confirmed,
    )
  }

  /** A hidden or locked object ignores the pointer: no joints, controls, gizmo or picks. */
  private interactive(entry: Entry): boolean {
    return (
      !entry.character.hidden &&
      !this.locked.has(entry.character.id) &&
      entry.character.id !== this.viewing
    )
  }

  private showJointOverlay(entry: Entry): boolean {
    if (this.setupPreview)
      return this.setupPreview.picking && this.setupPreview.characterId === entry.character.id
    // A fitted rig is posed through its controls; its joints show on request, unless the
    // joints are all there is to see, as on a skeleton made in Dilemma.
    return (
      !entry.character.rig?.confirmed || this.skeletonInPose || isAuthoredSkeleton(entry.character)
    )
  }

  private selectedPoseControl(entry: Entry): JointRef | null {
    const joints = this.state?.selection.joints
    const selected = joints?.length === 1 ? joints[0] : undefined
    if (selected?.characterId !== entry.character.id) return null
    const control = selectedControl(entry.character.skeleton, entry.character.rig, selected)
    return control ? { ...selected, control } : null
  }

  /** Solve `entry` from `take`, compiled once per clip and rig layout, or from its rest pose. */
  private useTake(entry: Entry, take: Clip | undefined | null): void {
    if (!take) {
      entry.clip = null
      entry.collisions = []
      return
    }
    let cached = this.clips.get(take)
    // Controls, pins and contacts are indexed by the rig's layout, so a refit compiles again.
    if (cached?.layout !== entry.skeleton.controlIds) {
      cached = {
        layout: entry.skeleton.controlIds,
        compiled: compileClip(take, entry.skeleton),
        collisions: compileCollisions(take, entry.character, entry.skeleton),
      }
      this.clips.set(take, cached)
    }
    entry.clip = cached.compiled
    entry.collisions = cached.collisions
  }

  private onResize(): void {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.cameras.resize(width / height)
    this.invalidate()
    if (this.setupPreview && this.setupSpace) this.frameRigSetup(false)
  }

  private onPointerDown = (event: PointerEvent) => {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      event.altKey ||
      this.rig.active ||
      this.gizmo.dragging ||
      this.selectionPointer
    )
      return
    const rect = this.canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (this.setupPreview) {
      if (this.setupPreview.picking) {
        const hit = this.pickSkeleton(x, y)
        if (hit?.dot) this.events.pick(hit.ref, false)
      }
      return
    }
    const canTransform = !event.shiftKey && !event.ctrlKey && !event.metaKey
    const pathHit = canTransform ? this.pickPath(x, y) : null
    if (pathHit) {
      // The key under the playhead sits on the object, where its gizmo wins.
      const underGizmo = pathHit.part === 'key' && pathHit.frame === this.state?.playhead.frame
      if (!(underGizmo && this.gizmo.grabHandle(event))) {
        const drag = new TranslateDrag()
        drag.begin(
          pathHit.point,
          this.camera,
          x,
          y,
          this.canvas.clientWidth,
          this.canvas.clientHeight,
        )
        this.pathPointer = { id: event.pointerId, x, y, hit: pathHit, drag, started: false }
        this.motionPaths.setHighlight(pathHit, pathHit)
      }
      this.canvas.setPointerCapture(event.pointerId)
      return
    }
    if (this.inset) {
      // With the objects out of view, only the paths and the gizmo take the pointer, and a
      // click on empty space keeps the selection whose paths are shown.
      if (canTransform && this.gizmo.grabHandle(event))
        this.canvas.setPointerCapture(event.pointerId)
      return
    }
    const hit = this.pickControl(x, y) ?? this.pickSkeleton(x, y)
    // A pose handle or the center of a joint dot takes priority over a nearby axis.
    if (
      canTransform &&
      !hit?.ref.control &&
      !(hit?.dot && hit.distance <= PICK_RADIUS_PX / 2) &&
      this.gizmo.grabHandle(event)
    ) {
      this.canvas.setPointerCapture(event.pointerId)
      return
    }
    const direct = canTransform && hit !== null
    this.selectionPointer = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      additive: event.shiftKey,
      hit: hit?.ref ?? null,
      direct,
      dragging: false,
    }
    this.canvas.setPointerCapture(event.pointerId)
    if (direct) this.events.pick(hit.ref, false)
  }

  private onPointerMove = (event: PointerEvent) => {
    if (this.setupPreview) {
      this.canvas.style.cursor = this.setupPreview.picking ? 'crosshair' : ''
      return
    }
    const path = this.pathPointer
    if (path) {
      if (path.id !== event.pointerId) return
      const rect = this.canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      if (!path.started) {
        if (Math.hypot(x - path.x, y - path.y) <= DRAG_THRESHOLD_PX) return
        path.started = true
        this.events.pathDragStart(path.hit)
      }
      const delta = path.drag.position(x, y, new Vector3()).sub(path.hit.point)
      this.events.pathDrag([delta.x, delta.y, delta.z], event.altKey)
      return
    }
    if (this.gizmo.move(event)) return
    const pointer = this.selectionPointer
    if (this.gizmo.dragging || this.rig.active) return
    if (!pointer) {
      const rect = this.canvas.getBoundingClientRect()
      const hover = this.pickPath(event.clientX - rect.left, event.clientY - rect.top)
      this.motionPaths.setHighlight(hover, null)
      if (!hover) this.gizmo.hover(event)
      return
    }
    if (pointer.id !== event.pointerId) return
    if (!pointer.dragging && !passedDragThreshold(pointer, event)) return
    if (pointer.direct) {
      if (pointer.dragging) return
      pointer.dragging = true
      const selected = this.state?.selection.joints
      const joint = selected?.length === 1 ? selected[0] : undefined
      const hit = pointer.hit
      if (hit && joint?.characterId === hit.characterId && joint.joint === hit.joint) {
        // Selection may have changed the active clip since the last render.
        this.solveAll()
        if (this.gizmo.grabJoint(pointer.id, pointer.x, pointer.y)) {
          this.clearSelectionPointer()
          this.gizmo.move(event)
        }
      }
      return
    }
    pointer.dragging = true
    this.events.marquee(this.selectionRectangle(pointer, event))
  }

  private onPointerUp = (event: PointerEvent) => {
    const path = this.pathPointer
    if (event.button === 0 && path?.id === event.pointerId) {
      if (!path.started) this.events.pathClick(path.hit)
      this.cancelPathDrag(true)
      return
    }
    if (event.button !== 0 || this.gizmo.finish(event.pointerId)) return
    const pointer = this.selectionPointer
    if (pointer?.id !== event.pointerId) return
    this.clearSelectionPointer()
    if (pointer.direct || this.rig.active || this.gizmo.dragging) return
    if (pointer.dragging || passedDragThreshold(pointer, event)) {
      this.events.pickBox(
        this.jointsInRectangle(this.selectionRectangle(pointer, event)),
        pointer.additive,
      )
    } else {
      const rect = this.canvas.getBoundingClientRect()
      this.events.pick(
        pointer.hit ?? this.pickMesh(pointer.x - rect.left, pointer.y - rect.top),
        pointer.additive,
      )
    }
  }

  // The system can take the pointer mid-drag (focus change, remote input). Keep
  // what the user moved rather than snapping it back; Escape is the way to cancel.
  private onPointerCancel = (event: PointerEvent) => {
    if (this.pathPointer?.id === event.pointerId) this.cancelPathDrag(true)
    this.gizmo.finish(event.pointerId, `${event.type} (${event.pointerType})`)
    if (this.selectionPointer?.id === event.pointerId) this.clearSelectionPointer()
  }

  private clearSelectionPointer(): void {
    const pointer = this.selectionPointer
    if (pointer?.dragging && !pointer.direct) this.events.marquee(null)
    this.selectionPointer = null
  }

  private selectionRectangle(pointer: SelectionPointer, event: PointerEvent): ViewportMarquee {
    const rect = this.canvas.getBoundingClientRect()
    const x = (value: number) => Math.min(rect.width, Math.max(0, value - rect.left))
    const y = (value: number) => Math.min(rect.height, Math.max(0, value - rect.top))
    const x1 = x(pointer.x)
    const x2 = x(event.clientX)
    const y1 = y(pointer.y)
    const y2 = y(event.clientY)
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    }
  }

  private jointsInRectangle(rect: ViewportMarquee): JointRef[] {
    const selected: JointRef[] = []
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const p = new Vector3()
    for (const entry of this.entries.values()) {
      if (!this.showJointOverlay(entry) || !this.interactive(entry)) continue
      for (let joint = 0; joint < entry.skeleton.count; joint++) {
        const offset = joint * WORLD_STRIDE + 12
        const world = entry.pose.world
        p.set(world[offset]!, world[offset + 1]!, world[offset + 2]!).project(this.camera)
        if (p.z < -1 || p.z > 1) continue
        const x = ((p.x + 1) * width) / 2
        const y = ((1 - p.y) * height) / 2
        if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)
          selected.push({ characterId: entry.character.id, joint })
      }
    }
    return selected
  }

  private pickPath(x: number, y: number): MotionPathHit | null {
    if (this.setupPreview) return null
    // A hidden or locked object's path stays drawn but ignores the pointer, like its joints.
    return this.motionPaths.pick(
      x,
      y,
      this.canvas.clientWidth,
      this.canvas.clientHeight,
      this.camera,
      ({ characterId }) => {
        const entry = this.entries.get(characterId)
        return !!entry && this.interactive(entry)
      },
    )
  }

  private pickControl(x: number, y: number): (SkeletonHit & { outOfReach: boolean }) | null {
    if (this.setupPreview) return null
    let hit: (SkeletonHit & { outOfReach: boolean }) | null = null
    for (const entry of this.entries.values()) {
      if (!this.interactive(entry)) continue
      const candidate = entry.controls.pick(
        x,
        y,
        this.canvas.clientWidth,
        this.canvas.clientHeight,
        this.camera,
      )
      if (candidate && nearer(hit, candidate.distance, candidate.depth)) hit = candidate
    }
    return hit
  }

  /** Pick the visible joint dots first, then the parent-to-child bone segments. */
  private pickSkeleton(x: number, y: number): SkeletonHit | null {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const point = new Vector2(x, y)
    let dot: SkeletonHit | null = null
    let bone: SkeletonHit | null = null
    for (const entry of this.entries.values()) {
      if (!this.showJointOverlay(entry) || !this.interactive(entry)) continue
      const characterId = entry.character.id
      const projected = Array.from({ length: entry.skeleton.count }, (_, joint) => {
        const p = worldPosition(entry.pose, joint).project(this.camera)
        p.x = ((p.x + 1) * width) / 2
        p.y = ((1 - p.y) * height) / 2
        return p
      })
      for (let joint = 0; joint < projected.length; joint++) {
        const p = projected[joint]!
        if (p.z < -1 || p.z > 1) continue
        const distance = Math.hypot(p.x - x, p.y - y)
        if (distance <= PICK_RADIUS_PX && nearer(dot, distance, p.z)) {
          dot = { ref: { characterId, joint }, distance, depth: p.z, dot: true }
        }
        const parent = entry.skeleton.parents[joint]!
        const a = projected[parent]
        if (!a || a.z < -1 || a.z > 1) continue
        const along = segmentFraction(point, a, p)
        const depth = a.z + (p.z - a.z) * along
        const distanceToBone = Math.hypot(
          x - (a.x + (p.x - a.x) * along),
          y - (a.y + (p.y - a.y) * along),
        )
        if (distanceToBone <= BONE_RADIUS_PX && nearer(bone, distanceToBone, depth)) {
          // The parent is the joint whose rotation moves this segment.
          bone = {
            ref: { characterId, joint: parent },
            distance: distanceToBone,
            depth,
            dot: false,
          }
        }
      }
    }
    return dot ?? bone
  }

  /** The joint that weighs most where the mesh was clicked. */
  private pickMesh(x: number, y: number): JointRef | null {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const raycaster = new Raycaster()
    raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), this.camera)
    let best: { ref: JointRef; distance: number } | null = null
    for (const entry of this.entries.values()) {
      if (!this.showJointOverlay(entry) || !this.interactive(entry)) continue
      const hit = entry.picker.pick(raycaster.ray)
      if (hit && (!best || hit.distance < best.distance)) {
        best = {
          ref: { characterId: entry.character.id, joint: hit.joint },
          distance: hit.distance,
        }
      }
    }
    return best?.ref ?? null
  }

  /**
   * The meshes of the selected objects, or of every object but the cameras when none is
   * selected. Never the camera the view looks through: the view can't frame itself.
   */
  private objectBounds(): Box3 {
    const picked = (this.state?.selection.objects ?? []).filter((id) => id !== this.viewing)
    const bounds = new Box3()
    for (const { assets, character } of this.entries.values()) {
      if (picked.length ? picked.includes(character.id) : !isCamera(character))
        bounds.expandByObject(assets.root, true)
    }
    return bounds
  }

  /** The selected joints, less the camera the view looks through. */
  private selectedJoints(): JointRef[] {
    const selected = this.state?.selection.joints ?? []
    return this.viewing
      ? selected.filter(({ characterId }) => characterId !== this.viewing)
      : selected
  }

  /** The middle of the selected joints or objects, for the view to turn about. */
  private selectionCenter(): Vector3 | null {
    if (this.setupPreview) return null
    if (this.state?.selection.objects.some((id) => id !== this.viewing)) {
      const bounds = this.objectBounds()
      return bounds.isEmpty() ? null : bounds.getCenter(new Vector3())
    }
    const selected = this.selectedJoints()
    if (selected.length === 0) return null
    const center = new Vector3()
    let count = 0
    for (const ref of selected) {
      const entry = this.entries.get(ref.characterId)
      if (!entry) continue
      center.add(worldPosition(entry.pose, ref.joint))
      count++
    }
    return count > 0 ? center.divideScalar(count) : null
  }
}

/** A wireframe of a camera: its frustum to `depth` meters, with a notch on top for up. */
function cameraFrustum(camera: PerspectiveCamera, depth: number): LineSegments {
  const h = Math.tan((camera.fov * Math.PI) / 360) * depth
  const w = h * camera.aspect
  const z = -depth
  const corners = [
    [-w, -h, z],
    [w, -h, z],
    [w, h, z],
    [-w, h, z],
  ]
  const points: number[] = []
  for (const [i, corner] of corners.entries()) {
    points.push(0, 0, 0, ...corner!, ...corner!, ...corners[(i + 1) % 4]!)
  }
  points.push(-w * 0.4, h * 1.12, z, w * 0.4, h * 1.12, z)
  points.push(w * 0.4, h * 1.12, z, 0, h * 1.5, z, 0, h * 1.5, z, -w * 0.4, h * 1.12, z)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  const frustum = new LineSegments(
    geometry,
    new LineBasicMaterial({
      color: '#c6cad3',
      transparent: true,
      opacity: 0.75,
      allowOverride: false,
    }),
  )
  frustum.position.copy(camera.position)
  frustum.quaternion.copy(camera.quaternion)
  return frustum
}

function passedDragThreshold(pointer: SelectionPointer, event: PointerEvent): boolean {
  return Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > DRAG_THRESHOLD_PX
}

function nearer(hit: SkeletonHit | null, distance: number, depth: number): boolean {
  return (
    !hit ||
    distance < hit.distance - 2 ||
    (Math.abs(distance - hit.distance) <= 2 && depth < hit.depth)
  )
}

function segmentFraction(point: Vector2, a: Vector3, b: Vector3): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  if (length === 0) return 0
  return Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length))
}

function worldPosition(pose: Pose, joint: number): Vector3 {
  const o = joint * WORLD_STRIDE
  return new Vector3(pose.world[o + 12], pose.world[o + 13], pose.world[o + 14])
}

/** Dot size from the character's height, so tiny and huge rigs both read. */
function jointRadius(pose: Pose, skeleton: CompiledSkeleton): number {
  const points = Array.from({ length: skeleton.count }, (_, i) => worldPosition(pose, i))
  const radius = new Sphere().setFromPoints(points).radius
  return Math.max(radius * 0.012, 0.002)
}

/**
 * The joints whose skin the selection outline covers: each selected joint and
 * the joints under it, up to the next joint a control owns. A pole covers the
 * whole limb it bends.
 */
function outlinedJoints(
  skeleton: CompiledSkeleton,
  selected: ReadonlySet<number>,
  control: ControlId | undefined,
): Set<number> {
  const owned = new Set(skeleton.controls)
  const starts = new Set(selected)
  if (control && controlKind(control) === 'bend') {
    for (const joint of selected) {
      const root = skeleton.parents[joint]!
      if (root >= 0) starts.add(root)
    }
  }
  const covered = new Set<number>()
  for (let joint = 0; joint < skeleton.count; joint++) {
    if (starts.has(joint)) {
      covered.add(joint)
      continue
    }
    const parent = skeleton.parents[joint]!
    if (parent >= 0 && covered.has(parent) && !owned.has(joint)) covered.add(joint)
  }
  return covered
}

/**
 * A camera drawn as its view alone: lines from the lens out to a 16:9 frame, with a triangle on
 * top for up. It has no surface, so it never hides what it looks at.
 */
function cameraLines(): BufferGeometry {
  const z = -FRUSTUM_DEPTH
  const h = FRUSTUM_DEPTH * Math.tan(MathUtils.degToRad(FIELD_OF_VIEW) / 2)
  const w = h * FRUSTUM_ASPECT
  const corners = [
    [-w, -h, z],
    [w, -h, z],
    [w, h, z],
    [-w, h, z],
  ] as const
  const points: number[] = []
  corners.forEach((corner, i) => {
    points.push(0, 0, 0, ...corner, ...corner, ...corners[(i + 1) % 4]!)
  })
  const top = h * 1.15
  const peak = h * 1.55
  const half = w * 0.35
  points.push(-half, top, z, half, top, z, half, top, z, 0, peak, z, 0, peak, z, -half, top, z)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  return geometry
}
