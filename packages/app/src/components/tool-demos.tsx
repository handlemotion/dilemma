import { useId, type CSSProperties, type ReactNode } from 'react'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { Stage, bezier, type Act, type Point } from '../stageshow/index.ts'

/**
 * Short recorded-style demos for the tooltips of tools that are easier shown than told. Each is a
 * miniature of the app in its own colors, plays the tool once and puts things back, so the loop
 * restarts where it began.
 */

export type ToolDemoName =
  | 'addLayer'
  | 'tween'
  | 'holdPose'
  | 'pinEffector'
  | 'motionTrails'
  | 'splitShot'
  | 'deleteShot'

export const toolDemoText: Record<ToolDemoName, string> = {
  addLayer: 'Adjusts a pose on a layer over the base animation, leaving its keys alone.',
  tween: 'Sets an in-between that favors the previous or the next key.',
  holdPose: 'Copies the previous key to the playhead, so the pose holds until then.',
  pinEffector: 'Keeps the hand or foot planted while you move the body.',
  motionTrails:
    'Draws the selected object’s path over the Preview range, a tick per frame. Drag a key or its handles to reshape the motion.',
  splitShot: 'Cuts the shot at the playhead into two shots.',
  deleteShot: 'Removes the shot, and the shots after it close the gap.',
}

export function ToolDemo({ name }: { name: ToolDemoName }) {
  switch (name) {
    case 'addLayer':
      return <AddLayerDemo />
    case 'tween':
      return <TweenDemo />
    case 'holdPose':
      return <HoldPoseDemo />
    case 'pinEffector':
      return <PinEffectorDemo />
    case 'motionTrails':
      return <MotionTrailsDemo />
    case 'splitShot':
      return <ShotsDemo mode="split" />
    case 'deleteShot':
      return <ShotsDemo mode="delete" />
  }
}

const W = 256
const H = 144

// The app's own colors (styles.css and packages/view).
const C = {
  viewport: '#343539',
  timeline: '#222225',
  raised: '#353539',
  line: '#36363a',
  text: '#c0c0c5',
  faint: '#929299',
  joint: '#0c8ce9',
  selected: '#fab94c',
  pinned: '#12816a',
  trail: '#007be6',
  trailKey: '#fa4c4d',
  ghost: '#6e6f76',
  key: '#c0c0c5',
  cut: '#fa4c4d',
}

const REST = { x: 214, y: 70 }
const HOLD = { cursor: 'preserve' } as const

// Travel: a soft departure and a long, soft arrival. Settle: arrives at speed and comes to rest.
const travel = bezier([0.45, 0, 0.1, 1])
const ARRIVE = 'cubic-bezier(0.25, 0.8, 0.25, 1)'

/** Eases a value over time a frame at a time, stopping with the stage. */
async function tween<S>(a: Act<S>, ms: number, frame: (t: number) => Partial<S>) {
  const start = performance.now()
  for (;;) {
    const t = Math.min(1, (performance.now() - start) / ms)
    a.put(frame(travel(t)))
    if (t >= 1) return
    await a.wait(16)
  }
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * t
const smooth = (t: number) => t * t * (3 - 2 * t)
const add = (p: Point, x: number, y: number): Point => ({ x: p.x + x, y: p.y + y })
const polar = (p: Point, r: number, deg: number): Point => {
  const rad = (deg * Math.PI) / 180
  return { x: p.x + r * Math.cos(rad), y: p.y + r * Math.sin(rad) }
}
const pathOf = (points: Point[]) =>
  points.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('')

function Scene({
  children,
  overlay,
  floor = true,
}: {
  children: ReactNode
  overlay?: ReactNode
  floor?: boolean
}) {
  return (
    <div className="tool-demo">
      <svg width={W} height={H} viewBox={'0 0 ' + W + ' ' + H} aria-hidden>
        <rect width={W} height={H} fill={C.viewport} />
        {floor && <Floor />}
        {children}
      </svg>
      {overlay}
    </div>
  )
}

/** A few floor lines in perspective, fading out toward the horizon. */
function Floor() {
  const id = useId()
  const horizon = 58
  const lines: ReactNode[] = []
  for (let i = -4; i <= 4; i++) {
    lines.push(
      <line key={'v' + i} x1={W / 2 + i * 14} y1={horizon} x2={W / 2 + i * 70} y2={H + 30} />,
    )
  }
  for (let k = 1; k <= 4; k++) {
    const y = horizon + (H + 30 - horizon) * (k / 4) ** 1.8
    lines.push(<line key={'h' + k} x1={0} y1={y} x2={W} y2={y} />)
  }
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.4" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id={id + 'm'}>
          <rect width={W} height={H} fill={'url(#' + id + ')'} />
        </mask>
      </defs>
      <g mask={'url(#' + id + 'm)'} stroke="#46474d" strokeWidth={1}>
        {lines}
      </g>
    </>
  )
}

/** A joint chain as the viewport draws a rig: lines between rings, the selected one filled. */
function Chain({
  points,
  selected,
  color = C.joint,
  ghost = false,
}: {
  points: Point[]
  selected?: number
  color?: string
  ghost?: boolean
}) {
  const stroke = ghost ? C.ghost : color
  return (
    <g opacity={ghost ? 0.7 : 1}>
      <path
        d={pathOf(points)}
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={ghost ? '3 3' : undefined}
      />
      {!ghost &&
        points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={i === selected ? 4.5 : 3.25}
            fill={i === selected ? C.selected : C.viewport}
            stroke={i === selected ? C.selected : stroke}
            strokeWidth={1.5}
          />
        ))}
    </g>
  )
}

/** A scene button drawn with the toolbar's own classes, for demos whose story starts with it. */
function SceneButton({
  icon,
  pressed,
  name,
}: {
  icon: ActionIconName
  pressed?: boolean
  name: string
}) {
  return (
    <div className="tool-demo-bar workspace-tools">
      <span
        className="shell-icon shell-rail-icon shell-toggle"
        data-icon-active={pressed || undefined}
        data-target={name}
      >
        <ActionIcon name={icon} />
      </span>
    </div>
  )
}

function Diamond({ at, color = C.key, size = 4.5 }: { at: Point; color?: string; size?: number }) {
  const d =
    'M' +
    at.x +
    ' ' +
    (at.y - size) +
    'l' +
    size +
    ' ' +
    size +
    'l' +
    -size +
    ' ' +
    size +
    'l' +
    -size +
    ' ' +
    -size +
    'z'
  return <path d={d} fill={color} />
}

/** Something small that appears in place: it grows from its center as it fades in. */
function Pop({ show, at, children }: { show: boolean; at: Point; children: ReactNode }) {
  return (
    <g
      className="tool-demo-pop"
      data-show={show || undefined}
      style={{ transformOrigin: at.x + 'px ' + at.y + 'px' }}
    >
      {children}
    </g>
  )
}

/** An arm hanging from a shoulder: shoulder, elbow, wrist and hand, lifted by angle. */
function arm(shoulder: Point, lift: number, bend = 30) {
  const a1 = 95 - lift
  const elbow = polar(shoulder, 32, a1)
  const wrist = polar(elbow, 30, a1 - bend)
  const hand = polar(wrist, 10, a1 - bend - 8)
  return [shoulder, elbow, wrist, hand]
}

/** A figure from the hips up, with one arm posed. */
function torso(shoulder: Point) {
  const neck = add(shoulder, -16, -4)
  return { spine: [add(neck, -2, 52), neck], shoulders: [neck, shoulder], head: add(neck, -1, -13) }
}

function Torso({ shoulder }: { shoulder: Point }) {
  const t = torso(shoulder)
  return (
    <>
      <Chain points={t.spine} />
      <Chain points={t.shoulders} />
      <circle cx={t.head.x} cy={t.head.y} r={7} fill="none" stroke={C.joint} strokeWidth={2} />
    </>
  )
}

/* Add Animation Layer */

type LayerState = { layer: boolean; lift: number; keyed: boolean }
const LAYER_SHOULDER = { x: 122, y: 30 }
const LAYER_LIFT = 58
const ROW = 20
const STRIP = H - ROW * 2
const frameX = (f: number) => 62 + f * 7.4
const LAYER_FRAME = 12

async function addLayerScript(a: Act<LayerState>) {
  await a.wait(500)
  await a.click('layer-button')
  a.put({ layer: true })
  await a.wait(700)
  const wrist0 = arm(LAYER_SHOULDER, 0)[2]!
  const reach = Math.hypot(wrist0.x - LAYER_SHOULDER.x, wrist0.y - LAYER_SHOULDER.y)
  const start =
    (Math.atan2(wrist0.y - LAYER_SHOULDER.y, wrist0.x - LAYER_SHOULDER.x) * 180) / Math.PI
  const along = (p: number) => polar(LAYER_SHOULDER, reach, start - LAYER_LIFT * p)
  await a.move(wrist0)
  await a.drag(along(1), (_, __, t) => a.put({ lift: LAYER_LIFT * t, keyed: t > 0.08 }), {
    duration: 900,
    path: along,
    ...HOLD,
  })
  a.put({ lift: LAYER_LIFT, keyed: true })
  await a.move(add(along(1), 40, 6))
  await a.wait(1600)
  await a.key('cmd+z')
  a.put({ keyed: false })
  await tween(a, 520, (t) => ({ lift: LAYER_LIFT * (1 - t) }))
  await a.wait(250)
  await a.key('cmd+z')
  a.put({ layer: false })
  await a.wait(500)
  await a.move(REST)
  await a.wait(400)
}

function AddLayerDemo() {
  return (
    <Stage<LayerState>
      width={W}
      height={H}
      theme="dark"
      keys="top"
      initial={{ layer: false, lift: 0, keyed: false }}
      poster={{ layer: true, lift: LAYER_LIFT, keyed: true }}
      script={addLayerScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const ph = frameX(LAYER_FRAME)
        const slide: CSSProperties = {
          transform: 'translateY(' + (s.layer ? 0 : ROW) + 'px)',
          transition: 'transform 480ms ' + ARRIVE,
        }
        return (
          <Scene overlay={<SceneButton icon="newClip" name="layer-button" />}>
            <Torso shoulder={LAYER_SHOULDER} />
            {s.lift > 1 && <Chain points={arm(LAYER_SHOULDER, 0)} ghost />}
            <Chain points={arm(LAYER_SHOULDER, s.lift)} selected={2} />
            <g style={slide}>
              <rect y={STRIP} width={W} height={ROW * 2} fill={C.timeline} />
              <line x1={0} x2={W} y1={STRIP + 0.5} y2={STRIP + 0.5} stroke={C.line} />
              <g opacity={s.layer ? 1 : 0} style={{ transition: 'opacity 240ms ease-out' }}>
                <rect y={STRIP} width={W} height={ROW} fill={C.joint} opacity={0.14} />
                <text x={10} y={STRIP + 13} fontSize={9} fill={C.text}>
                  Layer 1
                </text>
                <Pop show={s.keyed} at={{ x: ph, y: STRIP + ROW / 2 }}>
                  <Diamond at={{ x: ph, y: STRIP + ROW / 2 }} color={C.selected} />
                </Pop>
              </g>
            </g>
            <rect y={H - ROW} width={W} height={ROW} fill={C.timeline} />
            <line x1={0} x2={W} y1={H - ROW + 0.5} y2={H - ROW + 0.5} stroke={C.line} />
            <text x={10} y={H - ROW + 13} fontSize={9} fill={C.text}>
              Base
            </text>
            {[0, 12, 24].map((f) => (
              <Diamond key={f} at={{ x: frameX(f), y: H - ROW / 2 }} />
            ))}
            <line
              x1={ph}
              x2={ph}
              y1={s.layer ? STRIP : H - ROW}
              y2={H}
              stroke={C.joint}
              strokeWidth={1.25}
              style={{ transition: 'all 480ms ' + ARRIVE }}
            />
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Tween */

type TweenState = { bias: number }
const TWEEN_SHOULDER = { x: 120, y: 34 }
const TWEEN_LIFT = 80
const TRACK = { x0: 52, x1: 204, y: 124 }
const knobX = (bias: number) => lerp(TRACK.x0, TRACK.x1, bias)
const knobAt = (bias: number) => ({ x: knobX(bias), y: TRACK.y })

async function tweenScript(a: Act<TweenState>) {
  await a.wait(500)
  const slide = (to: number, ms: number) =>
    a.drag(
      knobAt(to),
      (p) => a.put({ bias: Math.min(1, Math.max(0, (p.x - TRACK.x0) / (TRACK.x1 - TRACK.x0))) }),
      {
        duration: ms,
        path: (p, from, end) => ({ x: lerp(from.x, end.x, p), y: TRACK.y }),
        ...HOLD,
      },
    )
  await a.move(knobAt(0.5))
  await slide(0.88, 900)
  await a.wait(700)
  await slide(0.16, 1100)
  await a.wait(700)
  await slide(0.5, 800)
  a.put({ bias: 0.5 })
  await a.wait(300)
  await a.move(REST)
  await a.wait(500)
}

function TweenDemo() {
  return (
    <Stage<TweenState>
      width={W}
      height={H}
      theme="dark"
      initial={{ bias: 0.5 }}
      poster={{ bias: 0.82 }}
      script={tweenScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const k = knobX(s.bias)
        const mid = knobX(0.5)
        return (
          <Scene>
            <Torso shoulder={TWEEN_SHOULDER} />
            <Chain points={arm(TWEEN_SHOULDER, 0)} ghost />
            <Chain points={arm(TWEEN_SHOULDER, TWEEN_LIFT)} ghost />
            <Chain points={arm(TWEEN_SHOULDER, TWEEN_LIFT * s.bias)} selected={2} />
            <rect y={104} width={W} height={H - 104} fill={C.timeline} />
            <line x1={0} x2={W} y1={104.5} y2={104.5} stroke={C.line} />
            <Diamond at={{ x: TRACK.x0 - 16, y: TRACK.y }} />
            <Diamond at={{ x: TRACK.x1 + 16, y: TRACK.y }} />
            <rect
              x={TRACK.x0}
              y={TRACK.y - 2}
              width={TRACK.x1 - TRACK.x0}
              height={4}
              rx={2}
              fill="#3a3a3f"
            />
            <rect
              x={Math.min(mid, k)}
              y={TRACK.y - 2}
              width={Math.abs(k - mid)}
              height={4}
              rx={2}
              fill={C.joint}
            />
            <line x1={mid} x2={mid} y1={TRACK.y - 6} y2={TRACK.y + 6} stroke="#5a5a60" />
            <circle cx={k} cy={TRACK.y} r={6} fill="#fff" />
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Hold Pose */

type HoldState = { hold: number; keyed: boolean }
const GRAPH = { x0: 30, x1: 232, low: 108, high: 34 }
const HOLD_FRAME = 10
const gx = (f: number) => lerp(GRAPH.x0, GRAPH.x1, f / 24)
const gy = (v: number) => lerp(GRAPH.low, GRAPH.high, v)
const before = (f: number) => smooth(f / 24)
const after = (f: number) => (f <= HOLD_FRAME ? 0 : smooth((f - HOLD_FRAME) / (24 - HOLD_FRAME)))
const curveAt = (f: number, hold: number) => lerp(before(f), after(f), hold)

async function holdScript(a: Act<HoldState>) {
  await a.wait(600)
  await a.click('hold-button')
  a.put({ keyed: true })
  await tween(a, 700, (t) => ({ hold: t }))
  await a.move(REST)
  await a.wait(1600)
  await a.key('cmd+z')
  a.put({ keyed: false })
  await tween(a, 600, (t) => ({ hold: 1 - t }))
  await a.wait(900)
}

function HoldPoseDemo() {
  return (
    <Stage<HoldState>
      width={W}
      height={H}
      theme="dark"
      keys="bottom-right"
      initial={{ hold: 0, keyed: false }}
      poster={{ hold: 1, keyed: true }}
      script={holdScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const points = Array.from({ length: 49 }, (_, i) => ({
          x: gx(i / 2),
          y: gy(curveAt(i / 2, s.hold)),
        }))
        const ph = gx(HOLD_FRAME)
        const now = { x: ph, y: gy(curveAt(HOLD_FRAME, s.hold)) }
        return (
          <Scene floor={false} overlay={<SceneButton icon="holdPose" name="hold-button" />}>
            <rect width={W} height={H} fill={C.timeline} />
            {[GRAPH.high, (GRAPH.high + GRAPH.low) / 2, GRAPH.low].map((y) => (
              <line key={y} x1={0} x2={W} y1={y + 0.5} y2={y + 0.5} stroke="#2e2e32" />
            ))}
            <line x1={ph} x2={ph} y1={0} y2={H} stroke={C.joint} strokeWidth={1.25} />
            <path
              d={pathOf(points)}
              fill="none"
              stroke={C.cut}
              strokeWidth={2}
              strokeLinecap="round"
            />
            <Diamond at={{ x: gx(0), y: gy(0) }} />
            <Diamond at={{ x: gx(24), y: gy(1) }} />
            <Pop show={s.keyed} at={{ x: ph, y: gy(0) }}>
              <Diamond at={{ x: ph, y: gy(0) }} color={C.selected} />
            </Pop>
            {!s.keyed && (
              <circle
                cx={now.x}
                cy={now.y}
                r={3}
                fill={C.timeline}
                stroke="#fff"
                strokeWidth={1.5}
              />
            )}
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Pin Effector */

type PinState = { pinned: boolean; hip: Point }
const HIP = { x: 128, y: 50 }
const ANKLE = { x: 140, y: 116 }
const TOE = { x: 158, y: 119 }
const THIGH = 35
const SHIN = 35
const HIP_DOWN = { x: 116, y: 76 }

/** Two-bone IK: where the knee sits for a hip and a planted ankle, bending forward. */
function knee(hip: Point, ankle: Point) {
  const dx = ankle.x - hip.x
  const dy = ankle.y - hip.y
  const d = Math.min(Math.hypot(dx, dy), THIGH + SHIN - 0.01)
  const cos = (THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d)
  const ang = Math.atan2(dy, dx) - Math.acos(Math.max(-1, Math.min(1, cos)))
  return { x: hip.x + THIGH * Math.cos(ang), y: hip.y + THIGH * Math.sin(ang) }
}

async function pinScript(a: Act<PinState>) {
  await a.wait(500)
  await a.click('pin-button')
  a.put({ pinned: true })
  await a.wait(500)
  await a.move(HIP)
  await a.drag(HIP_DOWN, (at, from) => a.put({ hip: add(HIP, at.x - from.x, at.y - from.y) }), {
    duration: 1000,
    ...HOLD,
  })
  a.put({ hip: HIP_DOWN })
  await a.wait(800)
  await a.drag(HIP, (at, from) => a.put({ hip: add(HIP_DOWN, at.x - from.x, at.y - from.y) }), {
    duration: 900,
    ...HOLD,
  })
  a.put({ hip: HIP })
  await a.wait(400)
  await a.click('pin-button')
  a.put({ pinned: false })
  await a.wait(300)
  await a.move(REST)
  await a.wait(500)
}

function PinEffectorDemo() {
  return (
    <Stage<PinState>
      width={W}
      height={H}
      theme="dark"
      initial={{ pinned: false, hip: HIP }}
      poster={{ pinned: true, hip: HIP_DOWN }}
      script={pinScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => (
        <Scene overlay={<SceneButton icon="pinEffector" pressed={s.pinned} name="pin-button" />}>
          <Chain points={[add(s.hip, 3, -46), s.hip]} />
          <Pop show={s.pinned} at={ANKLE}>
            <circle
              cx={ANKLE.x}
              cy={ANKLE.y}
              r={9}
              fill={C.pinned}
              fillOpacity={0.25}
              stroke={C.pinned}
              strokeWidth={1.5}
            />
          </Pop>
          <Chain points={[s.hip, knee(s.hip, ANKLE), ANKLE, TOE]} selected={2} />
        </Scene>
      )}
    </Stage>
  )
}

/* Motion Trails */

type TrailState = { on: boolean; frame: number }
const SHOULDER = { x: 128, y: 16 }
const SWING = 40
const CYCLE = 24

function swingAt(frame: number) {
  const swing = SWING * Math.cos((2 * Math.PI * frame) / CYCLE)
  const elbow = polar(SHOULDER, 46, 90 - swing)
  const wrist = polar(elbow, 40, 90 - swing * 1.25)
  return [SHOULDER, elbow, wrist]
}

const TRAIL = Array.from({ length: CYCLE / 2 + 1 }, (_, f) => swingAt(f)[2]!)

async function trailScript(a: Act<TrailState>) {
  await a.wait(500)
  await a.click('trail-button')
  a.put({ on: true })
  await a.move(REST)
  await a.wait(600)
  const start = performance.now()
  for (;;) {
    const t = Math.min(1, (performance.now() - start) / 3600)
    a.put({ frame: t * CYCLE * 2 })
    if (t >= 1) break
    await a.wait(16)
  }
  await a.wait(500)
  await a.click('trail-button')
  a.put({ on: false })
  await a.move(REST)
  await a.wait(600)
}

function MotionTrailsDemo() {
  return (
    <Stage<TrailState>
      width={W}
      height={H}
      theme="dark"
      initial={{ on: false, frame: 0 }}
      poster={{ on: true, frame: 3 }}
      script={trailScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => (
        <Scene overlay={<SceneButton icon="motionTrails" pressed={s.on} name="trail-button" />}>
          <g className="tool-demo-trail" data-show={s.on || undefined}>
            <path d={pathOf(TRAIL)} pathLength={1} fill="none" stroke={C.trail} strokeWidth={1.5} />
            {TRAIL.map((p, f) => {
              const key = f === 0 || f === CYCLE / 2
              return (
                <circle
                  key={f}
                  cx={p.x}
                  cy={p.y}
                  r={key ? 3 : 1.75}
                  fill={key ? C.trailKey : C.trail}
                />
              )
            })}
          </g>
          <Chain points={swingAt(s.frame)} selected={2} />
        </Scene>
      )}
    </Stage>
  )
}

/* Split Shot and Delete Shot */

type ShotsState = { split: boolean; selected: boolean; gone: boolean }
const LANE = { y: 34, h: 64 }
const CUT_X = 104
const GAP = 2

function Shot({
  x0,
  x1,
  name,
  selected,
  style,
}: {
  x0: number
  x1: number
  name: string
  selected?: boolean
  style?: CSSProperties
}) {
  const id = useId()
  const w = Math.max(0, x1 - x0)
  return (
    <g style={style}>
      <clipPath id={id}>
        <rect x={x0} y={LANE.y} width={w} height={LANE.h} rx={5} />
      </clipPath>
      <g clipPath={'url(#' + id + ')'}>
        <rect x={x0} y={LANE.y} width={w} height={LANE.h} fill={C.raised} />
        <rect x={x0} y={LANE.y} width={w} height={44} fill={C.viewport} />
        {Array.from({ length: Math.ceil(w / 40) }, (_, i) => (
          <line
            key={i}
            x1={x0 + 40 * (i + 1)}
            x2={x0 + 40 * (i + 1)}
            y1={LANE.y}
            y2={LANE.y + 44}
            stroke="#000"
            strokeOpacity={0.3}
          />
        ))}
        <text x={x0 + 6} y={LANE.y + 57} fontSize={9} fill="#ededee">
          {name}
        </text>
        {selected && (
          <rect x={x0} y={LANE.y} width={w} height={LANE.h} fill={C.joint} opacity={0.22} />
        )}
      </g>
      {selected && (
        <rect
          x={x0 + 0.75}
          y={LANE.y + 0.75}
          width={w - 1.5}
          height={LANE.h - 1.5}
          rx={4.5}
          fill="none"
          stroke={C.joint}
          strokeWidth={1.5}
        />
      )}
    </g>
  )
}

async function splitScript(a: Act<ShotsState>) {
  await a.wait(700)
  await a.key('cmd+b')
  a.put({ split: true })
  await a.wait(1800)
  await a.key('cmd+z')
  a.put({ split: false })
  await a.wait(1200)
}

async function deleteScript(a: Act<ShotsState>) {
  await a.wait(500)
  await a.click({ at: 'shot-b', x: 0.6, y: 0.35 })
  a.put({ selected: true })
  await a.move(REST)
  await a.wait(300)
  await a.key('backspace')
  a.put({ gone: true })
  await a.wait(1800)
  await a.key('cmd+z')
  a.put({ gone: false })
  await a.wait(700)
  await a.click({ x: 128, y: 124 })
  a.put({ selected: false })
  await a.move(REST)
  await a.wait(500)
}

function ShotsDemo({ mode }: { mode: 'split' | 'delete' }) {
  const split = mode === 'split'
  return (
    <Stage<ShotsState>
      width={W}
      height={H}
      theme="dark"
      keys="bottom"
      initial={{ split: false, selected: false, gone: false }}
      poster={
        split
          ? { split: true, selected: false, gone: false }
          : { split: false, selected: true, gone: true }
      }
      script={split ? splitScript : deleteScript}
      {...(split ? {} : { cursor: { at: REST, idle: false } })}
    >
      {(s) => {
        const A = { x0: 12, x1: split ? 160 : 92 }
        const B = { x0: A.x1 + GAP, x1: split ? 244 : 170 }
        const Cc = { x0: B.x1 + GAP, x1: 244 }
        const shift = s.gone ? -(B.x1 - B.x0 + GAP) : 0
        const ripple: CSSProperties = {
          transform: 'translateX(' + shift + 'px)',
          transition:
            'transform 520ms ' + (s.gone ? 'cubic-bezier(0.45, 0, 0.1, 1) 140ms' : ARRIVE),
        }
        return (
          <Scene floor={false}>
            <rect width={W} height={H} fill={C.timeline} />
            {Array.from({ length: 13 }, (_, i) => (
              <line
                key={i}
                x1={12 + i * 19.3}
                x2={12 + i * 19.3}
                y1={18}
                y2={i % 2 ? 22 : 16}
                stroke="#4e4e53"
              />
            ))}
            {split ? (
              <>
                <Shot x0={A.x0} x1={s.split ? CUT_X - GAP / 2 : A.x1} name="SH010" />
                <g opacity={s.split ? 1 : 0}>
                  <Shot x0={CUT_X + GAP / 2} x1={A.x1} name="SH020" />
                </g>
                <Shot x0={B.x0} x1={B.x1} name={s.split ? 'SH030' : 'SH020'} />
                <line x1={CUT_X} x2={CUT_X} y1={10} y2={H} stroke={C.cut} strokeWidth={1.25} />
                <rect x={CUT_X - 4} y={10} width={8} height={8} rx={2} fill={C.cut} />
              </>
            ) : (
              <>
                <Shot x0={A.x0} x1={A.x1} name="SH010" />
                <g
                  data-target="shot-b"
                  opacity={s.gone ? 0 : 1}
                  style={{ transition: 'opacity 160ms ease-out' + (s.gone ? '' : ' 360ms') }}
                >
                  <Shot x0={B.x0} x1={B.x1} name="SH020" selected={s.selected} />
                </g>
                <Shot x0={Cc.x0} x1={Cc.x1 + 80} name="SH030" style={ripple} />
              </>
            )}
          </Scene>
        )
      }}
    </Stage>
  )
}
