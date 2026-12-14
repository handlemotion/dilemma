import { debugLog } from '../debug-log.ts'
import { chainJoints, RIG_ROLES, type JointRef } from '@dilemma/core'
import { Viewport, type RigSetupPreview } from '@dilemma/view'
import { useCallback, useEffect, useRef } from 'react'
import { beginTransform, moveCamera, selectJoints } from '../animation.ts'
import { editor, useEditorState } from '../editor.ts'
import { beginPathEdit, pathEdit, sampleMotionPaths, type PathEditStart } from '../motion-path.ts'
import { onionSkinsAsync } from '../onion-skin.ts'
import { beginRange } from '../solve-client.ts'
import { navigationOf, usePreferences } from '../preferences.ts'
import { chainsStep, pickRigJoint, rigSetupSteps } from '../rig-setup.ts'
import { useUi, type RigSetupDraft } from '../ui-store.ts'
import { curveEditCommand, type ChannelEdit } from './curve-channels.ts'
import { RigSetupGuide } from './rig-review.tsx'
import { ViewportToaster } from './viewport-notice.tsx'
import { ViewCube } from './view-cube.tsx'
import { ViewportGuides } from './viewport-tools.tsx'
import { leaveNamedView, reportViewRotation, setViewTurner } from '../views.ts'
import { syncSkeletonAssets } from '../skeleton-tools.ts'

let current: Viewport | null = null

const jointKey = ({ characterId, joint, control }: JointRef) =>
  JSON.stringify([characterId, joint, control])

function setupPreview(setup: RigSetupDraft | null): RigSetupPreview | null {
  if (!setup) return null
  const step = setup.step === null ? null : rigSetupSteps[setup.step]!
  const focusHeight = step?.focusHeight ?? null
  const roles = step ? (focusHeight === null ? RIG_ROLES : step.roles) : []
  const mapped = roles.flatMap((role) => {
    const joint = setup.joints[role]
    return joint === undefined ? [] : [joint]
  })
  const highlighted = setup.previewRole && setup.joints[setup.previewRole]
  const chains = setup.step === chainsStep
  const character = chains
    ? editor.getState().doc.characters.find(({ id }) => id === setup.characterId)
    : undefined
  // The chains step marks every chained joint, and the first end of a chain being picked.
  const chained = character
    ? [
        ...setup.chains.flatMap(
          ({ root, tip }) => chainJoints(character.skeleton, root, tip) ?? [],
        ),
        ...(setup.chainPick?.root != null ? [setup.chainPick.root] : []),
      ]
    : []
  return {
    characterId: setup.characterId,
    overview: setup.step === null,
    focusHeight,
    focusJoints: mapped.length === roles.length ? mapped : [],
    highlightedJoints: chains ? chained : typeof highlighted === 'number' ? [highlighted] : mapped,
    picking: setup.pickRole !== null || setup.chainPick !== null,
  }
}

function reserveGuideSpace(viewport: Viewport, surface: HTMLCanvasElement, island: HTMLElement) {
  const view = surface.getBoundingClientRect()
  const card = island.getBoundingClientRect()
  const bottom = getComputedStyle(island).getPropertyValue('--rig-guide-edge') === 'bottom'
  viewport.setRigSetupSpace({
    right: bottom ? 0 : Math.max(view.width * 0.38, view.right - card.left + 12),
    bottom: bottom ? Math.max(0, view.bottom - card.top + 12) : 0,
  })
}

/** The mounted viewport, for commands like Frame Selection. */
export function activeViewport(): Viewport | null {
  return current
}

/**
 * Hosts the three.js viewport. Editor state flows to it by subscription,
 * outside React rendering, so a per-frame update never re-renders React.
 */
export function ViewportPanel() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const guide = useRef<HTMLElement>(null)
  const view = useRef<Viewport>(null)
  const marquee = useUi((s) => s.viewportMarquee)
  const cameraInset = useUi((s) => s.motionPaths === 'camera' && !s.rigSetup)
  const inset = useRef<HTMLCanvasElement>(null)
  const setup = useUi((s) => s.rigSetup)
  const setupCharacter = useEditorState(({ doc }) =>
    doc.characters.find(({ id }) => id === setup?.characterId),
  )
  const attachGuide = useCallback((island: HTMLElement | null) => {
    guide.current = island
    const surface = canvas.current
    if (!island || !surface) return
    const measure = () => {
      if (view.current) reserveGuideSpace(view.current, surface, island)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    observer.observe(island)
    measure()
    return () => {
      observer.disconnect()
      guide.current = null
    }
  }, [])

  useEffect(() => {
    view.current?.setCameraInset(cameraInset ? inset.current : null)
  }, [cameraInset])

  useEffect(() => {
    let transform: ReturnType<typeof beginTransform> | undefined
    let pathDrag: { start: PathEditStart; edit: ChannelEdit | null } | null = null
    const surface = canvas.current!
    const background = getComputedStyle(surface).getPropertyValue('--color-viewport').trim()
    const viewport = new Viewport(surface, background, {
      pick(joint, additive) {
        if (useUi.getState().rigSetup) {
          if (joint) pickRigJoint(joint)
          return
        }
        const { joints } = editor.getState().selection
        if (!joint) {
          if (!additive) selectJoints([])
          return
        }
        if (!additive) return selectJoints([joint])
        const id = jointKey(joint)
        const has = joints.some((j) => jointKey(j) === id)
        selectJoints(has ? joints.filter((j) => jointKey(j) !== id) : [...joints, joint])
      },
      pickBox(hits, additive) {
        if (!additive) {
          selectJoints(hits)
          return
        }
        if (hits.length === 0) return
        const { joints } = editor.getState().selection
        const existing = new Set(joints.map(jointKey))
        selectJoints([...joints, ...hits.filter((joint) => !existing.has(jointKey(joint)))])
      },
      marquee: useUi.getState().setViewportMarquee,
      transformStart(joint) {
        transform = beginTransform(joint)
      },
      transformChange(key) {
        transform?.preview(key)
      },
      transformEnd(commit, reason) {
        if (reason) debugLog('transform interrupted', { reason, commit })
        transform?.finish(commit)
        transform = undefined
      },
      pathClick({ frame }) {
        editor.setPlayhead({ frame })
      },
      pathDragStart(target) {
        const start = beginPathEdit(editor.getState(), target)
        pathDrag = start ? { start, edit: null } : null
      },
      pathDrag(delta, free) {
        if (!pathDrag) return
        pathDrag.edit = pathEdit(pathDrag.start, delta, free)
        useUi.getState().setCurveDraft({ clipId: pathDrag.start.clipId, edits: [pathDrag.edit] })
      },
      pathDragEnd(commit) {
        const drag = pathDrag
        pathDrag = null
        useUi.getState().setCurveDraft(null)
        if (!commit || !drag?.edit) return
        const label = drag.start.part === 'key' ? 'Move Path Key' : 'Shape Path Tangent'
        editor.run(curveEditCommand(drag.start.clipId, [drag.edit], label))
      },
      cameraMove: moveCamera,
      cameraMoveStart() {
        useUi.getState().setPlaying(false)
      },
      viewTurn: leaveNamedView,
      viewRotate: reportViewRotation,
    })
    current = viewport
    view.current = viewport
    setViewTurner((angle) => viewport.lookFrom(angle))
    // lets a script drive the viewport when the app is checked without a person
    if (import.meta.env.DEV) Object.assign(window, { __viewport: viewport })
    viewport.setNavigation(navigationOf(usePreferences.getState()))
    const offPreferences = usePreferences.subscribe((p) => viewport.setNavigation(navigationOf(p)))
    viewport.setDisplay(useUi.getState().viewportSettings)
    viewport.setAssets(useUi.getState().assets)
    viewport.setTransformMode(useUi.getState().transformMode)
    viewport.setLocked(new Set(useUi.getState().lockedObjects))
    let previous = editor.getState()
    viewport.setState(previous)
    viewport.setRigSetupPreview(setupPreview(useUi.getState().rigSetup))
    let trailUpdate = 0
    let closed = false
    const showPaths = () => useUi.getState().motionPaths !== 'off'
    function updateMotionPaths() {
      if (trailUpdate) cancelAnimationFrame(trailUpdate)
      if (!showPaths() || useUi.getState().rigSetup) {
        trailUpdate = 0
        beginRange('motion-paths')
        viewport.setMotionPaths([])
        return
      }
      trailUpdate = requestAnimationFrame(() => {
        trailUpdate = 0
        const ui = useUi.getState()
        // The paths on screen stay until the worker answers; a newer refresh makes this one null.
        void sampleMotionPaths(drafted(), ui.workArea).then((paths) => {
          if (paths && !closed) viewport.setMotionPaths(paths)
        })
      })
    }
    /** The shown state with the curve edits in flight, so a path follows its own drag. */
    function drafted() {
      const state = displayed()
      const draft = useUi.getState().curveDraft
      if (!draft || useUi.getState().historyPreview !== null) return state
      return { ...state, doc: curveEditCommand(draft.clipId, draft.edits).apply(state.doc).doc }
    }
    if (showPaths()) updateMotionPaths()
    const showOnion = () => {
      const { onionSkin, playing, rigSetup } = useUi.getState()
      return onionSkin.shown && !playing && !rigSetup
    }
    function updateOnionSkins() {
      if (!showOnion()) {
        beginRange('onion-skins')
        viewport.setOnionSkins([])
        return
      }
      void onionSkinsAsync(drafted(), useUi.getState().onionSkin).then((skins) => {
        if (skins && !closed) viewport.setOnionSkins(skins)
      })
    }
    if (showOnion()) updateOnionSkins()
    if (guide.current) reserveGuideSpace(viewport, surface, guide.current)
    function displayed(state = editor.getState()) {
      const index = useUi.getState().historyPreview
      return index === null ? state : { ...state, ...editor.revision(index) }
    }
    const offEditor = editor.subscribe((state) => {
      const { viewCamera } = useUi.getState().viewportSettings
      if (viewCamera && !state.doc.characters.some(({ id }) => id === viewCamera))
        useUi.getState().setViewportSettings({ viewCamera: null })
      if (
        showPaths() &&
        (state.doc !== previous.doc ||
          state.selection !== previous.selection ||
          state.playhead.clipId !== previous.playhead.clipId)
      )
        updateMotionPaths()
      if (
        state.doc !== previous.doc ||
        state.playhead !== previous.playhead ||
        state.selection !== previous.selection
      ) {
        if (useUi.getState().transformDraft) {
          debugLog('transform cancelled', {
            doc: state.doc !== previous.doc,
            playhead: state.playhead !== previous.playhead,
            selection: state.selection !== previous.selection,
          })
        }
        viewport.cancelTransform()
        if (useUi.getState().transformDraft) useUi.getState().setTransformDraft(null)
      }
      if (showOnion() && (state.doc !== previous.doc || state.playhead !== previous.playhead))
        updateOnionSkins()
      if (state.doc !== previous.doc) syncSkeletonAssets(state.doc)
      previous = state
      viewport.setState(displayed(state))
    })
    const offUi = useUi.subscribe((ui, prev) => {
      if (ui.historyPreview !== prev.historyPreview || ui.curveDraft !== prev.curveDraft) {
        const state = editor.getState()
        const draft = ui.curveDraft
        const doc = draft
          ? curveEditCommand(draft.clipId, draft.edits).apply(state.doc).doc
          : state.doc
        viewport.setState(ui.historyPreview === null ? { ...state, doc } : displayed(state), false)
      }
      if (ui.viewportSettings !== prev.viewportSettings) viewport.setDisplay(ui.viewportSettings)
      if (ui.assets !== prev.assets) viewport.setAssets(ui.assets)
      if (ui.transformMode !== prev.transformMode) viewport.setTransformMode(ui.transformMode)
      if (ui.lockedObjects !== prev.lockedObjects) viewport.setLocked(new Set(ui.lockedObjects))
      if (ui.rigSetup !== prev.rigSetup) viewport.setRigSetupPreview(setupPreview(ui.rigSetup))
      if (
        ui.historyPreview !== prev.historyPreview ||
        ui.motionPaths !== prev.motionPaths ||
        (ui.motionPaths !== 'off' &&
          (ui.workArea !== prev.workArea ||
            ui.curveDraft !== prev.curveDraft ||
            ui.transformMode !== prev.transformMode ||
            Boolean(ui.rigSetup) !== Boolean(prev.rigSetup)))
      )
        updateMotionPaths()
      if (
        ui.onionSkin !== prev.onionSkin ||
        ui.playing !== prev.playing ||
        Boolean(ui.rigSetup) !== Boolean(prev.rigSetup) ||
        (ui.onionSkin.shown &&
          (ui.historyPreview !== prev.historyPreview || ui.curveDraft !== prev.curveDraft))
      )
        updateOnionSkins()
      if (ui.playing && !prev.playing) {
        if (ui.transformDraft) debugLog('transform cancelled', { playing: ui.playing })
        viewport.cancelTransform()
        if (ui.transformDraft) ui.setTransformDraft(null)
      }
      if (
        ui.historyPreview !== prev.historyPreview ||
        ui.transformDraft !== prev.transformDraft ||
        ui.unkeyedTransforms !== prev.unkeyedTransforms
      ) {
        const { transformDraft: draft, unkeyedTransforms } = useUi.getState()
        viewport.setTransformPreviews(
          ui.historyPreview !== null
            ? []
            : draft?.key
              ? [...unkeyedTransforms, { joint: draft.joint, key: draft.key }]
              : unkeyedTransforms,
        )
      }
    })
    if (useUi.getState().motionPaths === 'camera') viewport.setCameraInset(inset.current)
    const stats = setInterval(() => useUi.getState().setFps(viewport.stats.fps), 500)
    return () => {
      closed = true
      beginRange('motion-paths')
      beginRange('onion-skins')
      clearInterval(stats)
      if (trailUpdate) cancelAnimationFrame(trailUpdate)
      offEditor()
      offUi()
      offPreferences()
      viewport.dispose()
      setViewTurner(null)
      view.current = null
      current = null
    }
  }, [])

  return (
    <div className="rig-viewport relative h-full w-full">
      <div className="size-full">
        <canvas
          ref={canvas}
          aria-label="Character viewport"
          className="block h-full w-full outline-none"
          tabIndex={-1}
        />
      </div>
      <ViewportGuides />
      <ViewCube />
      {cameraInset && (
        <figure
          aria-label="Camera view"
          className="pointer-events-none absolute top-2 left-2 m-0 aspect-video w-[24%] max-w-80 min-w-40 overflow-hidden rounded-lg border border-white/15 bg-viewport"
        >
          <canvas ref={inset} className="block size-full" />
        </figure>
      )}
      <ViewportToaster />
      {setupCharacter && setup && (
        <RigSetupGuide
          key={setupCharacter.id}
          character={setupCharacter}
          setup={setup}
          guideRef={attachGuide}
          returnFocus={() => canvas.current?.focus()}
        />
      )}
      {marquee && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute border border-primary bg-primary/15 mix-blend-multiply"
          style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}
        />
      )}
    </div>
  )
}
