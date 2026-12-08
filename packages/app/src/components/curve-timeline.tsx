import {
  clipForLayer,
  controlJoint,
  curveValue,
  IDENTITY_TRANSFORM,
  isAdditiveLayer,
  propertyControl,
  rotationAxes,
  rotationProperty,
  validAxisCurves,
  type Character,
  type Clip,
  type CurveAxis,
  type CurveInterpolation,
  type CurveKey,
  type CurveTangent,
  type Quat,
  type Vec3,
} from '@dilemma/core'
import {
  compileClip,
  compileSkeleton,
  createPose,
  LOCAL_STRIDE,
  sampleClip,
  solvePose,
} from '@dilemma/solve'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { deleteKeys, filterEulerCurves } from '../animation.ts'
import { controlValue } from '../pose-tools.ts'
import { commitWorkArea, editor } from '../editor.ts'
import { currentTiming, useViewTiming } from '../sequence.ts'
import { ActionIcon } from '../icons/action.tsx'
import { resolveWorkArea, useUi } from '../ui-store.ts'
import {
  canEulerFilter,
  channelEdits,
  channelGroups,
  channelId,
  curveEditCommand,
  groupKey,
  hasPoint,
  type ChannelGroup,
  type CurveChannel,
} from './curve-channels.ts'
import { mountCurveGraph, tangentFor, type GraphCurve } from './curve-graph.ts'

const actionClass = 'shell-icon focus-visible:outline-primary'
const fieldClass =
  'h-6 min-w-0 rounded-md bg-raised px-1.5 text-ink outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-45'

interface CurveWorkspaceProps {
  clip: Clip
  character: Character
  /** The curves to draw, one per selected property axis. */
  channels: readonly CurveChannel[]
  colors: readonly string[]
  frame: number
  workStart: number
  workEnd: number
  seek(frame: number): void
}

/** The graph editor. The timeline's own row list picks which curves it draws. */
export function CurveWorkspace({
  clip,
  character,
  channels,
  colors,
  frame: playheadFrame,
  workStart,
  workEnd,
  seek,
}: CurveWorkspaceProps) {
  const groups = useMemo(() => channelGroups(clip, channels), [clip, channels])
  const curves = useMemo(
    () =>
      channels.map((channel, index): GraphCurve => ({
        id: channelId(channel),
        color: colors[index]!,
        keys: groups.get(groupKey(channel))!.curves[channel.axis],
      })),
    [channels, colors, groups],
  )
  const selection = useUi((state) => state.curveSelection)
  const picked = useMemo(
    () =>
      selection.filter(({ curve, frame }) =>
        curves.some(({ id, keys }) => id === curve && keys.some((key) => key.frame === frame)),
      ),
    [selection, curves],
  )
  const host = useRef<HTMLDivElement>(null)
  const graph = useRef<ReturnType<typeof mountCurveGraph> | null>(null)
  const current = useRef({ clip, channels, groups, curves, seek })
  const timing = useViewTiming()
  const view = {
    curves,
    selection: picked,
    frame: playheadFrame,
    workStart,
    workEnd,
    start: timing.start,
    end: timing.end,
  }
  const initial = useRef(view)
  const target = channels.map(channelId).join('|')

  useLayoutEffect(() => {
    current.current = { clip, channels, groups, curves, seek }
    graph.current?.update(view)
    if (picked.length !== selection.length) useUi.getState().setCurveSelection(picked)
  })

  useLayoutEffect(() => {
    useUi.getState().setCurveTarget({ clipId: clip.id, channels })
    // The target follows the set of drawn curves, not each edit to their keys.
  }, [clip.id, target])

  useLayoutEffect(() => {
    const instance = mountCurveGraph(
      host.current!,
      {
        select: (points) => useUi.getState().setCurveSelection(points),
        seek: (next) => current.current.seek(next),
        commit,
        preview(next) {
          const ui = useUi.getState()
          if (!next) return ui.setCurveDraft(null)
          const base = current.current
          const edits = channelEdits(base.channels, base.groups, next)
          if (!isCurrent() || !edits.every((edit) => valid(edit.curves))) return
          // A drag back to where it started has no edits left: show the document again.
          if (!edits.length) return ui.setCurveDraft(null)
          if (ui.playing) ui.setPlaying(false)
          ui.setCurveDraft({ clipId: base.clip.id, edits })
        },
        keydown(event) {
          const key = event.key.toLowerCase()
          if (event.altKey || ((event.metaKey || event.ctrlKey) && key !== 'a')) return
          if (key === 'delete' || key === 'backspace') deleteKeys()
          else if (key === 'a') {
            useUi
              .getState()
              .setCurveSelection(
                current.current.curves.flatMap(({ id, keys }) =>
                  keys.map(({ frame }) => ({ curve: id, frame })),
                ),
              )
          } else if (key === 'f') instance.fit(true)
          else if (key === '[' || key === ']') {
            const { doc, playhead } = editor.getState()
            const ui = useUi.getState()
            const { start, end } = resolveWorkArea(currentTiming(), ui.workArea ?? doc.workArea)
            commitWorkArea({
              start: key === '[' ? Math.min(playhead.frame, end) : start,
              end: key === ']' ? Math.max(playhead.frame, start) : end,
            })
          } else return
          event.preventDefault()
        },
      },
      initial.current,
    )
    graph.current = instance
    return () => {
      instance.destroy()
      graph.current = null
      useUi.getState().setCurveTarget(null)
    }
  }, [])

  function isCurrent() {
    const { doc, playhead } = editor.getState()
    return doc.clips.find(({ id }) => id === playhead.clipId) === current.current.clip
  }

  function valid(next: readonly CurveKey[][]) {
    const { sceneTiming } = editor.getState().doc
    const base = current.current.clip
    return (
      !next.some((keys) => keys.length) ||
      validAxisCurves(
        next,
        Math.min(base.start, sceneTiming.start),
        Math.max(base.end, sceneTiming.end),
      )
    )
  }

  function commit(next: readonly CurveKey[][], label: string) {
    const base = current.current
    const edits = channelEdits(base.channels, base.groups, next)
    if (!isCurrent() || !edits.length || !edits.every((edit) => valid(edit.curves))) return false
    const ui = useUi.getState()
    ui.setPlaying(false)
    try {
      editor.run(curveEditCommand(base.clip.id, edits, label))
      return true
    } catch (error) {
      ui.setError(error instanceof Error ? error.message : String(error))
      return false
    }
  }

  function changeSelected(
    label: string,
    edit: (key: CurveKey, index: number, keys: CurveKey[]) => CurveKey,
  ) {
    commit(
      curves.map(({ id, keys }) =>
        keys.map((key, index) => (hasPoint(picked, id, key.frame) ? edit(key, index, keys) : key)),
      ),
      label,
    )
  }

  /** The pose value of each axis at `frame`, for keys added where a curve has none yet. */
  function sample(group: ChannelGroup, axes: readonly CurveAxis[], frame: number): Vec3 {
    const { joint, property, curves: source } = group
    const additive = isAdditiveLayer(clip, group.layerId)
    const rest = additive ? IDENTITY_TRANSFORM : character.skeleton.joints[joint]!.rest
    const defaults: Vec3 =
      property === 'translations'
        ? rest.translation
        : property === 'scales'
          ? rest.scale
          : rotationProperty(property)
            ? rotationAxes(rest.rotation)
            : [0, 0, 0]
    const sampled = source.map((keys, axis) => curveValue(keys, frame) ?? defaults[axis]!) as Vec3
    const missingAxis = axes.some((axis) => source[axis].length === 0)
    const bakedRotation = rotationProperty(property) && group.channel && !group.channel.curves
    const control = propertyControl(property)
    if (control) {
      if (!missingAxis && !bakedRotation) return sampled
      // A control's shown value is what the solve gives it, with or without keys.
      const skeleton = compileSkeleton(character.skeleton, character.rig)
      const pose = createPose(skeleton)
      solvePose(skeleton, compileClip(clip, skeleton.count), frame, pose)
      const value = controlValue(
        skeleton,
        pose,
        control,
        controlJoint(character.skeleton, character.rig, control)!,
      )
      const solved = value.length === 4 ? rotationAxes(value as Quat, sampled) : (value as Vec3)
      for (const axis of axes)
        if (bakedRotation || !source[axis].length) sampled[axis] = solved[axis]
      return sampled
    }
    if (property === 'ikTarget') {
      if (!missingAxis) return sampled
      const skeleton = compileSkeleton(character.skeleton, character.rig)
      const pose = createPose(skeleton)
      solvePose(skeleton, compileClip(clip, skeleton.count), frame, pose)
      return [pose.ik.target[0]!, pose.ik.target[1]!, pose.ik.target[2]!]
    }
    if (!missingAxis && !bakedRotation) return sampled
    const editable = clipForLayer(clip, group.layerId)
    const skeleton = compileSkeleton(character.skeleton, character.rig)
    const local = skeleton.rest.slice()
    if (additive) {
      // An additive layer's missing axes hold no offset; only its own keys count.
      if (!bakedRotation) return sampled
      local.set(IDENTITY_TRANSFORM.rotation, joint * LOCAL_STRIDE + 3)
    }
    // Missing axes inherit the pose beneath the editable pass. In particular,
    // resolve inherited Euler axes before applying any authored rotation curves.
    const from = bakedRotation ? editable : { ...editable, tracks: [] }
    sampleClip(compileClip(additive ? { ...from, layers: [] } : from, skeleton.count), frame, local)
    const offset = joint * LOCAL_STRIDE
    if (property === 'rotations') {
      const q = offset + 3
      const rotation = rotationAxes(
        [local[q]!, local[q + 1]!, local[q + 2]!, local[q + 3]!],
        bakedRotation ? sampled : undefined,
      )
      for (const axis of axes) {
        if (bakedRotation || !source[axis].length) sampled[axis] = rotation[axis]
      }
    } else {
      const base = offset + (property === 'scales' ? 7 : 0)
      for (const axis of axes) if (!source[axis].length) sampled[axis] = local[base + axis]!
    }
    return sampled
  }

  function addKeys() {
    const { frame } = editor.getState().playhead
    const next = curves.map(({ keys }) => keys)
    for (const [key, group] of groups) {
      const members = channels.flatMap((channel, index) =>
        groupKey(channel) === key ? [{ axis: channel.axis, index }] : [],
      )
      const values = sample(
        group,
        members.map(({ axis }) => axis),
        frame,
      )
      for (const { axis, index } of members) {
        const keys = next[index]!
        if (keys.some((entry) => entry.frame === frame)) continue
        const previous = keys.findLast((entry) => entry.frame < frame)
        next[index] = [
          ...keys,
          { frame, value: values[axis], interpolation: previous?.interpolation ?? 'linear' },
        ].toSorted((a, b) => a.frame - b.frame)
      }
    }
    commit(next, 'Add curve keys')
    useUi.getState().setCurveSelection(curves.map(({ id }) => ({ curve: id, frame })))
  }

  const selectedKeys = picked.flatMap(
    ({ curve, frame }) =>
      curves.find(({ id }) => id === curve)?.keys.filter((key) => key.frame === frame) ?? [],
  )
  const interpolation = sharedValue(selectedKeys.map((key) => key.interpolation))
  const tangent = sharedValue(selectedKeys.map((key) => key.tangent?.mode ?? 'auto'))
  const empty = !curves.some(({ keys }) => keys.length)
  return (
    <div className="flex min-h-0 min-w-0 flex-col bg-timeline">
      <div className="flex h-9 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-panel px-2">
        <button
          type="button"
          className={actionClass}
          aria-label="Add Key"
          disabled={!curves.length}
          onClick={addKeys}
          title="Add a key at the playhead on each shown curve"
        >
          <ActionIcon name="setKey" />
        </button>
        <button
          type="button"
          className={actionClass}
          aria-label="Delete Curve Keys"
          disabled={!picked.length}
          onClick={deleteKeys}
          title="Delete selected keys (Delete)"
        >
          <ActionIcon name="deleteKey" />
        </button>
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-line" />
        <select
          className={`${fieldClass} w-28 shrink-0`}
          aria-label="Curve interpolation"
          title="Interpolation after each selected key"
          disabled={!picked.length}
          value={interpolation}
          onChange={(event) => {
            const mode = event.currentTarget.value as CurveInterpolation
            changeSelected('Set curve interpolation', (key) => ({ ...key, interpolation: mode }))
          }}
        >
          <option value="" disabled>
            Interpolation
          </option>
          <option value="constant">Stepped</option>
          <option value="linear">Linear</option>
          <option value="bezier">Bézier</option>
        </select>
        <select
          className={`${fieldClass} w-24 shrink-0`}
          aria-label="Curve tangents"
          title="Tangent type for selected keys"
          disabled={!picked.length}
          value={tangent}
          onChange={(event) => {
            const mode = event.currentTarget.value as CurveTangent['mode'] | 'auto'
            changeSelected('Set curve tangents', (key, index, keys) => {
              if (mode !== 'auto') return { ...key, tangent: tangentFor(keys, index, mode) }
              const { tangent: _tangent, ...automatic } = key
              return automatic
            })
          }}
        >
          <option value="" disabled>
            Tangents
          </option>
          <option value="auto">Automatic</option>
          <option value="aligned">Aligned</option>
          <option value="free">Free</option>
        </select>
        <button
          type="button"
          className={actionClass}
          aria-label="Euler Filter"
          disabled={!canEulerFilter(clip, channels)}
          onClick={filterEulerCurves}
          title="Euler Filter"
        >
          <ActionIcon name="eulerFilter" />
        </button>
        <button
          type="button"
          className={actionClass}
          aria-label="Fit Curves"
          onClick={() => graph.current?.fit(false)}
          title="Fit shown curves to the clip (F fits selected keys)"
        >
          <ActionIcon name="fitCurves" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0" />
        {empty && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center pl-14 text-muted">
            {curves.length ? 'Add a key at the playhead.' : 'Select a property to see its curve.'}
          </div>
        )}
      </div>
    </div>
  )
}

function sharedValue(values: readonly string[]): string {
  const first = values[0]
  return first && values.every((value) => value === first) ? first : ''
}
