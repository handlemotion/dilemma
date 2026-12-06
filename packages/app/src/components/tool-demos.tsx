import { useId, type ReactNode } from 'react'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { Stage, type Act, type Point } from '../stageshow/index.ts'

/**
 * Short recorded-style demos for the richer toolbar tooltips. Each one is a
 * miniature viewport drawn in the app's own colors, with a cursor that uses
 * the tool once and puts things back, so the loop restarts where it began.
 */

export type ToolDemoName = 'move' | 'rotate' | 'scale' | 'setKey' | 'pinEffector' | 'motionTrails'

export const toolDemoText: Record<ToolDemoName, string> = {
  move: 'Drag an arrow to slide along one axis, or the center to move freely.',
  rotate: 'Drag a ring to turn the selection around that axis.',
  scale: 'Drag a handle to stretch one axis, or the center to scale evenly.',
  setKey: 'Records the pose of the selected joints at the playhead.',
  pinEffector: 'Keeps the hand or foot planted while you move the body.',
  motionTrails: 'Draws the selected joint’s path over the Preview range, one dot per frame.',
}

export function ToolDemo({ name }: { name: ToolDemoName }) {
  switch (name) {
    case 'move':
      return <MoveDemo />
    case 'rotate':
      return <RotateDemo />
    case 'scale':
      return <ScaleDemo />
    case 'setKey':
      return <SetKeyDemo />
    case 'pinEffector':
      return <PinEffectorDemo />
    case 'motionTrails':
      return <MotionTrailsDemo />
  }
}

const W = 256
const H = 144

// The app's viewport palette (packages/view).
const C = {
  joint: '#0c8ce9',
  selected: '#fab94c',
  edited: '#d9802a',
  pinned: '#12816a',
  trail: '#007be6',
  trailKey: '#fa4c4d',
  x: '#e5484d',
  y: '#46a758',
  z: '#3e8ef7',
  active: '#ffd23f',
  clay: '#a9aeb8',
}

const REST = { x: 214, y: 128 }
const GIZMO_DRAG = { cursor: 'preserve' } as const

/** Eases a value over time, a frame at a time, stopping with the stage. */
async function tween<S>(a: Act<S>, ms: number, frame: (t: number) => Partial<S>) {
  const start = performance.now()
  for (;;) {
    const t = Math.min(1, (performance.now() - start) / ms)
    a.put(frame(t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2))
    if (t >= 1) return
    await a.wait(16)
  }
}

const pts = (p: number[]) => p.join(' ')
const add = (p: Point, x: number, y: number): Point => ({ x: p.x + x, y: p.y + y })
const polar = (p: Point, r: number, deg: number): Point => {
  const rad = (deg * Math.PI) / 180
  return { x: p.x + r * Math.cos(rad), y: p.y + r * Math.sin(rad) }
}

function Scene({ children, overlay }: { children: ReactNode; overlay?: ReactNode }) {
  return (
    <div className="tool-demo">
      <svg width={W} height={H} viewBox={'0 0 ' + W + ' ' + H} aria-hidden>
        <Floor />
        {children}
      </svg>
      {overlay}
    </div>
  )
}

/** A floor grid in perspective, fading toward the horizon. */
function Floor() {
  const id = useId()
  const horizon = 46
  const lines: ReactNode[] = []
  for (let i = -9; i <= 9; i++) {
    lines.push(
      <line
        key={'v' + i}
        x1={W / 2 + i * 9}
        y1={horizon}
        x2={W / 2 + i * 54}
        y2={H + 20}
        stroke={i === 0 ? '#595a60' : '#44454a'}
      />,
    )
  }
  for (let k = 1; k <= 7; k++) {
    const y = horizon + (H + 20 - horizon) * (k / 7) ** 1.7
    lines.push(<line key={'h' + k} x1={0} y1={y} x2={W} y2={y} stroke="#44454a" />)
  }
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.25" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.75" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id={id + 'm'}>
          <rect width={W} height={H} fill={'url(#' + id + ')'} />
        </mask>
      </defs>
      <rect width={W} height={H} fill="#343539" />
      <g mask={'url(#' + id + 'm)'} strokeWidth={1}>
        {lines}
      </g>
    </>
  )
}

/** A bone: a slim wedge from its joint to the child, the way the viewport draws a rig. */
function Bone({ from, to, color = C.joint }: { from: Point; to: Point; color?: string }) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const nx = (-dy / len) * 4
  const ny = (dx / len) * 4
  const mid = { x: from.x + dx * 0.2, y: from.y + dy * 0.2 }
  const d =
    'M' +
    from.x +
    ' ' +
    from.y +
    'L' +
    (mid.x + nx) +
    ' ' +
    (mid.y + ny) +
    'L' +
    to.x +
    ' ' +
    to.y +
    'L' +
    (mid.x - nx) +
    ' ' +
    (mid.y - ny) +
    'Z'
  return (
    <path
      d={d}
      fill={color}
      fillOpacity={0.28}
      stroke={color}
      strokeWidth={1}
      strokeLinejoin="round"
    />
  )
}

function Joint({
  at,
  color = C.joint,
  fill,
  r = 4.5,
}: {
  at: Point
  color?: string
  fill?: string
  r?: number
}) {
  return (
    <circle cx={at.x} cy={at.y} r={r} fill={fill ?? '#343539'} stroke={color} strokeWidth={1.75} />
  )
}

/** A scene button drawn with the toolbar's own classes, for demos whose story starts with it. */
function SceneButton({
  icon,
  pressed,
  name,
}: {
  icon: ActionIconName
  pressed: boolean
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

function axisColor(axis: string, active: string | null, own: string) {
  if (active === axis) return C.active
  return own
}

function axisOpacity(axis: string, active: string | null) {
  return active && active !== axis ? 0.3 : 1
}

/* Move */

type MoveState = { dx: number; dy: number; active: 'x' | 'y' | 'c' | null }
const MOVE_ORIGIN = { x: 116, y: 86 }
const MOVE_PARENT = { x: 94, y: 136 }

async function moveScript(a: Act<MoveState>) {
  await a.wait(500)
  await a.move({ at: 'move-x', x: 0.55, y: 0.5 })
  a.put({ active: 'x' })
  let start = a.center('move-x')
  await a.drag(add(start, 46, 2), (at, from) => a.put({ dx: at.x - from.x }), {
    duration: 750,
    ...GIZMO_DRAG,
  })
  a.put({ dx: 46, active: null })
  await a.wait(350)
  await a.move({ at: 'move-y', x: 0.5, y: 0.45 })
  a.put({ active: 'y' })
  start = a.center('move-y')
  await a.drag(add(start, 2, -28), (at, from) => a.put({ dy: at.y - from.y }), {
    duration: 650,
    ...GIZMO_DRAG,
  })
  a.put({ dy: -28, active: null })
  await a.wait(600)
  await a.move('move-c')
  a.put({ active: 'c' })
  start = a.center('move-c')
  await a.drag(
    add(start, -46, 28),
    (at, from) => a.put({ dx: 46 + at.x - from.x, dy: -28 + at.y - from.y }),
    { duration: 800, ...GIZMO_DRAG },
  )
  a.put({ dx: 0, dy: 0, active: null })
  await a.wait(400)
  await a.move(REST)
  await a.wait(500)
}

function MoveDemo() {
  return (
    <Stage<MoveState>
      width={W}
      height={H}
      theme="dark"
      initial={{ dx: 0, dy: 0, active: null }}
      poster={{ dx: 46, dy: -28, active: null }}
      script={moveScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const j = add(MOVE_ORIGIN, s.dx, s.dy)
        const child = add(j, 38, -10)
        return (
          <Scene>
            <Bone from={MOVE_PARENT} to={j} />
            <Bone from={j} to={child} />
            <Joint at={MOVE_PARENT} />
            <Joint at={child} />
            <Joint at={j} color={C.selected} fill={C.selected} r={5} />
            <g strokeWidth={1.75} strokeLinecap="round">
              <g opacity={axisOpacity('z', s.active)}>
                <line x1={j.x} y1={j.y} x2={j.x - 20} y2={j.y + 14} stroke={C.z} />
                <path d={arrowHead(add(j, -20, 14), 145)} fill={C.z} />
              </g>
              <g data-target="move-x" data-cursor="pointer" opacity={axisOpacity('x', s.active)}>
                <rect x={j.x + 8} y={j.y - 6} width={42} height={12} fill="transparent" />
                <line
                  x1={j.x}
                  y1={j.y}
                  x2={j.x + 42}
                  y2={j.y}
                  stroke={axisColor('x', s.active, C.x)}
                />
                <path d={arrowHead(add(j, 42, 0), 0)} fill={axisColor('x', s.active, C.x)} />
              </g>
              <g data-target="move-y" data-cursor="pointer" opacity={axisOpacity('y', s.active)}>
                <rect x={j.x - 6} y={j.y - 50} width={12} height={42} fill="transparent" />
                <line
                  x1={j.x}
                  y1={j.y}
                  x2={j.x}
                  y2={j.y - 42}
                  stroke={axisColor('y', s.active, C.y)}
                />
                <path d={arrowHead(add(j, 0, -42), -90)} fill={axisColor('y', s.active, C.y)} />
              </g>
              <rect
                data-target="move-c"
                data-cursor="pointer"
                x={j.x - 5}
                y={j.y - 5}
                width={10}
                height={10}
                fill={s.active === 'c' ? C.active : 'transparent'}
                fillOpacity={0.35}
                stroke={axisColor('c', s.active, '#e8e8ea')}
                strokeWidth={1.25}
                opacity={axisOpacity('c', s.active)}
              />
            </g>
          </Scene>
        )
      }}
    </Stage>
  )
}

function arrowHead(tip: Point, deg: number) {
  const back = polar(tip, -8, deg)
  const l = polar(back, 3.5, deg - 90)
  const r = polar(back, 3.5, deg + 90)
  const end = polar(tip, 2, deg)
  return 'M' + end.x + ' ' + end.y + 'L' + l.x + ' ' + l.y + 'L' + r.x + ' ' + r.y + 'Z'
}

/* Rotate */

type RotateState = { turn: number; active: boolean }
const ROT_CENTER = { x: 124, y: 78 }
const ROT_PARENT = { x: 70, y: 114 }
const ROT_R = 32
const ROT_FROM = -62
const ROT_TURN = 72

async function rotateScript(a: Act<RotateState>) {
  await a.wait(500)
  const grip = polar(ROT_CENTER, ROT_R, ROT_FROM)
  await a.move(grip)
  a.put({ active: true })
  const along = (from: number, by: number) => (p: number) => polar(ROT_CENTER, ROT_R, from + by * p)
  const angle = (at: Point) =>
    (Math.atan2(at.y - ROT_CENTER.y, at.x - ROT_CENTER.x) * 180) / Math.PI
  await a.drag(
    polar(ROT_CENTER, ROT_R, ROT_FROM + ROT_TURN),
    (at) => a.put({ turn: angle(at) - ROT_FROM }),
    {
      duration: 1000,
      path: along(ROT_FROM, ROT_TURN),
      ...GIZMO_DRAG,
    },
  )
  a.put({ turn: ROT_TURN, active: false })
  await a.wait(1100)
  a.put({ active: true })
  await a.drag(grip, (at) => a.put({ turn: angle(at) - ROT_FROM }), {
    duration: 800,
    path: along(ROT_FROM + ROT_TURN, -ROT_TURN),
    ...GIZMO_DRAG,
  })
  a.put({ turn: 0, active: false })
  await a.wait(400)
  await a.move(REST)
  await a.wait(500)
}

function RotateDemo() {
  return (
    <Stage<RotateState>
      width={W}
      height={H}
      theme="dark"
      initial={{ turn: 0, active: false }}
      poster={{ turn: ROT_TURN, active: false }}
      script={rotateScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const j = ROT_CENTER
        const child = polar(j, 50, -24 + s.turn)
        const hand = polar(child, 16, -4 + s.turn)
        const a0 = polar(j, ROT_R, ROT_FROM)
        const a1 = polar(j, ROT_R, ROT_FROM + s.turn)
        const wedge =
          'M' +
          j.x +
          ' ' +
          j.y +
          'L' +
          a0.x +
          ' ' +
          a0.y +
          'A' +
          ROT_R +
          ' ' +
          ROT_R +
          ' 0 ' +
          (s.turn > 180 ? 1 : 0) +
          ' 1 ' +
          a1.x +
          ' ' +
          a1.y +
          'Z'
        return (
          <Scene>
            <Bone from={ROT_PARENT} to={j} />
            <Bone from={j} to={child} />
            <Bone from={child} to={hand} />
            <Joint at={ROT_PARENT} />
            <Joint at={child} />
            <Joint at={j} color={C.selected} fill={C.selected} r={5} />
            {s.turn > 0.5 && (
              <path
                d={wedge}
                fill={C.active}
                fillOpacity={0.16}
                stroke={C.active}
                strokeOpacity={0.5}
              />
            )}
            <g fill="none" strokeWidth={1.6}>
              <circle
                cx={j.x}
                cy={j.y}
                r={ROT_R + 6}
                stroke="#8a8a90"
                strokeOpacity={0.5}
                strokeWidth={1}
              />
              <ellipse
                cx={j.x}
                cy={j.y}
                rx={10}
                ry={ROT_R}
                stroke={C.x}
                opacity={s.active ? 0.3 : 1}
              />
              <ellipse
                cx={j.x}
                cy={j.y}
                rx={ROT_R}
                ry={10}
                stroke={C.y}
                opacity={s.active ? 0.3 : 1}
              />
              <circle cx={j.x} cy={j.y} r={ROT_R} stroke={s.active ? C.active : C.z} />
            </g>
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Scale */

type ScaleState = { sx: number; sy: number; active: 'x' | 'y' | 'c' | null }
const SCALE_O = { x: 116, y: 80 }
const CUBE = 36
const HANDLE = 34

async function scaleScript(a: Act<ScaleState>) {
  await a.wait(500)
  await a.move('scale-x')
  a.put({ active: 'x' })
  let start = a.center('scale-x')
  await a.drag(
    add(start, 22, 1),
    (at, from) => a.put({ sx: 1 + (at.x - from.x) / (CUBE / 2) / 1.4 }),
    { duration: 650, ...GIZMO_DRAG },
  )
  const sx = 1 + 22 / (CUBE / 2) / 1.4
  a.put({ sx, active: null })
  await a.wait(350)
  await a.move('scale-y')
  a.put({ active: 'y' })
  start = a.center('scale-y')
  await a.drag(
    add(start, 1, -18),
    (at, from) => a.put({ sy: 1 + (from.y - at.y) / (CUBE / 2) / 1.4 }),
    { duration: 600, ...GIZMO_DRAG },
  )
  const sy = 1 + 18 / (CUBE / 2) / 1.4
  a.put({ sy, active: null })
  await a.wait(700)
  await a.move('scale-c')
  a.put({ active: 'c' })
  start = a.center('scale-c')
  await a.drag(
    add(start, -16, 12),
    (_, __, t) => a.put({ sx: sx + (1 - sx) * t, sy: sy + (1 - sy) * t }),
    { duration: 750, ...GIZMO_DRAG },
  )
  a.put({ sx: 1, sy: 1, active: null })
  await a.wait(400)
  await a.move(REST)
  await a.wait(500)
}

function ScaleDemo() {
  return (
    <Stage<ScaleState>
      width={W}
      height={H}
      theme="dark"
      initial={{ sx: 1, sy: 1, active: null }}
      poster={{ sx: 1.87, sy: 1.71, active: null }}
      script={scaleScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const o = SCALE_O
        const w = (CUBE * s.sx) / 2
        const h = (CUBE * s.sy) / 2
        const d = { x: 12, y: -8 }
        const x0 = o.x - w
        const x1 = o.x + w
        const y0 = o.y - h
        const y1 = o.y + h
        const hx = o.x + HANDLE + (s.sx - 1) * (CUBE / 2) * 1.4
        const hy = o.y - HANDLE - (s.sy - 1) * (CUBE / 2) * 1.4
        return (
          <Scene>
            <ellipse cx={o.x + 6} cy={y1 + 4} rx={w + 10} ry={5} fill="#000" opacity={0.18} />
            <g stroke="#ff9a1f" strokeWidth={1.25} strokeLinejoin="round">
              <polygon
                points={pts([x0, y0, x1, y0, x1 + d.x, y0 + d.y, x0 + d.x, y0 + d.y])}
                fill="#c6cad2"
              />
              <polygon
                points={pts([x1, y0, x1 + d.x, y0 + d.y, x1 + d.x, y1 + d.y, x1, y1])}
                fill="#81858e"
              />
              <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={C.clay} />
            </g>
            <g strokeWidth={1.75}>
              <g opacity={axisOpacity('z', s.active)}>
                <line x1={o.x} y1={o.y} x2={o.x - 20} y2={o.y + 14} stroke={C.z} />
                <rect x={o.x - 24} y={o.y + 10} width={7} height={7} fill={C.z} />
              </g>
              <g data-target="scale-x" data-cursor="pointer" opacity={axisOpacity('x', s.active)}>
                <line x1={o.x} y1={o.y} x2={hx} y2={o.y} stroke={axisColor('x', s.active, C.x)} />
                <rect
                  x={hx - 3.5}
                  y={o.y - 3.5}
                  width={7}
                  height={7}
                  fill={axisColor('x', s.active, C.x)}
                />
              </g>
              <g data-target="scale-y" data-cursor="pointer" opacity={axisOpacity('y', s.active)}>
                <line x1={o.x} y1={o.y} x2={o.x} y2={hy} stroke={axisColor('y', s.active, C.y)} />
                <rect
                  x={o.x - 3.5}
                  y={hy - 3.5}
                  width={7}
                  height={7}
                  fill={axisColor('y', s.active, C.y)}
                />
              </g>
              <rect
                data-target="scale-c"
                data-cursor="pointer"
                x={o.x - 5}
                y={o.y - 5}
                width={10}
                height={10}
                fill={s.active === 'c' ? C.active : '#e8e8ea'}
                fillOpacity={s.active === 'c' ? 0.6 : 0.25}
                stroke={axisColor('c', s.active, '#e8e8ea')}
                strokeWidth={1.25}
                opacity={axisOpacity('c', s.active)}
              />
            </g>
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Set Key */

type KeyState = { bend: number; keyed: boolean; edited: boolean }
const KEY_SHOULDER = { x: 92, y: 72 }
const KEY_ELBOW = { x: 128, y: 60 }
const FOREARM = 34
const BEND_FROM = 40
const BEND_TO = -24
const TL_TOP = 100
const frameX = (f: number) => 22 + f * 8.9
const PLAYHEAD = 12

async function setKeyScript(a: Act<KeyState>) {
  await a.wait(500)
  const wrist = polar(KEY_ELBOW, FOREARM, BEND_FROM)
  await a.move(wrist)
  const along = (p: number) => polar(KEY_ELBOW, FOREARM, BEND_FROM + (BEND_TO - BEND_FROM) * p)
  await a.drag(
    along(1),
    (_, __, t) => a.put({ bend: BEND_FROM + (BEND_TO - BEND_FROM) * t, edited: t > 0.05 }),
    {
      duration: 800,
      path: along,
      ...GIZMO_DRAG,
    },
  )
  a.put({ bend: BEND_TO, edited: true })
  await a.move(add(along(1), 34, 22))
  await a.wait(250)
  await a.key('s')
  a.put({ keyed: true, edited: false })
  await a.wait(1500)
  await a.key('cmd+z')
  a.put({ keyed: false })
  await tween(a, 420, (t) => ({ bend: BEND_TO + (BEND_FROM - BEND_TO) * t }))
  await a.wait(300)
  await a.move(REST)
  await a.wait(400)
}

function SetKeyDemo() {
  return (
    <Stage<KeyState>
      width={W}
      height={H}
      theme="dark"
      keys="top"
      initial={{ bend: BEND_FROM, keyed: false, edited: false }}
      poster={{ bend: BEND_TO, keyed: true, edited: false }}
      script={setKeyScript}
      cursor={{ at: REST, idle: false }}
    >
      {(s) => {
        const wrist = polar(KEY_ELBOW, FOREARM, s.bend)
        const tip = polar(wrist, 12, s.bend + 10)
        const ph = frameX(PLAYHEAD)
        return (
          <Scene>
            <Bone from={KEY_SHOULDER} to={KEY_ELBOW} />
            <Bone from={KEY_ELBOW} to={wrist} />
            <Bone from={wrist} to={tip} />
            <Joint at={KEY_SHOULDER} />
            <Joint at={KEY_ELBOW} />
            <Joint
              at={wrist}
              color={s.edited ? C.edited : C.selected}
              fill={s.edited ? C.edited : C.selected}
              r={5}
            />
            <rect y={TL_TOP} width={W} height={H - TL_TOP} fill="#222225" />
            <line x1={0} x2={W} y1={TL_TOP + 0.5} y2={TL_TOP + 0.5} stroke="#36363a" />
            {Array.from({ length: 25 }, (_, f) => (
              <line
                key={f}
                x1={frameX(f)}
                x2={frameX(f)}
                y1={TL_TOP + 14}
                y2={TL_TOP + (f % 6 === 0 ? 8 : 11)}
                stroke="#4e4e53"
              />
            ))}
            {[0, 24].map((f) => (
              <text key={f} x={frameX(f) + 3} y={TL_TOP + 11} fontSize={8} fill="#929299">
                {f}
              </text>
            ))}
            <rect y={TL_TOP + 22} width={W} height={18} fill="#fff" opacity={0.035} />
            {[0, 24].map((f) => (
              <Diamond key={f} x={frameX(f)} y={TL_TOP + 31} color="#c0c0c5" />
            ))}
            <line x1={ph} x2={ph} y1={TL_TOP + 2} y2={H} stroke={C.joint} strokeWidth={1.25} />
            <path d={'M' + (ph - 4) + ' ' + (TL_TOP + 1) + 'h8v5l-4 4l-4 -4z'} fill={C.joint} />
            <g
              className="tool-demo-pop"
              data-show={s.keyed || undefined}
              style={{ transformOrigin: ph + 'px ' + (TL_TOP + 31) + 'px' }}
            >
              <Diamond x={ph} y={TL_TOP + 31} color={C.selected} />
            </g>
          </Scene>
        )
      }}
    </Stage>
  )
}

function Diamond({ x, y, color }: { x: number; y: number; color: string }) {
  return <path d={'M' + x + ' ' + (y - 5) + 'l5 5l-5 5l-5 -5z'} fill={color} />
}

/* Pin Effector */

type PinState = { pinned: boolean; hip: Point }
const HIP = { x: 132, y: 54 }
const ANKLE = { x: 142, y: 114 }
const TOE = { x: 160, y: 118 }
const THIGH = 32
const SHIN = 32
const HIP_DOWN = { x: 120, y: 76 }

/** Two-bone IK: where the knee sits for a hip and a planted ankle, bending forward. */
function knee(hip: Point, ankle: Point) {
  const dx = ankle.x - hip.x
  const dy = ankle.y - hip.y
  const d = Math.min(Math.hypot(dx, dy), THIGH + SHIN - 0.01)
  const base = Math.atan2(dy, dx)
  const cos = (THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d)
  const bend = Math.acos(Math.max(-1, Math.min(1, cos)))
  const ang = base - bend
  return { x: hip.x + THIGH * Math.cos(ang), y: hip.y + THIGH * Math.sin(ang) }
}

async function pinScript(a: Act<PinState>) {
  await a.wait(500)
  await a.click('pin-button')
  a.put({ pinned: true })
  await a.wait(500)
  await a.move(HIP)
  await a.drag(HIP_DOWN, (at, from) => a.put({ hip: add(HIP, at.x - from.x, at.y - from.y) }), {
    duration: 850,
    ...GIZMO_DRAG,
  })
  a.put({ hip: HIP_DOWN })
  await a.wait(700)
  await a.drag(HIP, (at, from) => a.put({ hip: add(HIP_DOWN, at.x - from.x, at.y - from.y) }), {
    duration: 750,
    ...GIZMO_DRAG,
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
      {(s) => {
        const k = knee(s.hip, ANKLE)
        const chest = add(s.hip, 4, -44)
        return (
          <Scene overlay={<SceneButton icon="pinEffector" pressed={s.pinned} name="pin-button" />}>
            <Bone from={s.hip} to={chest} />
            <Bone from={s.hip} to={k} />
            <Bone from={k} to={ANKLE} />
            <Bone from={ANKLE} to={TOE} />
            <Joint at={chest} />
            <Joint at={k} />
            <Joint at={TOE} />
            <Joint at={s.hip} />
            <g
              className="tool-demo-pop"
              data-show={s.pinned || undefined}
              style={{ transformOrigin: ANKLE.x + 'px ' + ANKLE.y + 'px' }}
            >
              <circle
                cx={ANKLE.x}
                cy={ANKLE.y}
                r={8.5}
                fill={C.pinned}
                fillOpacity={0.25}
                stroke={C.pinned}
                strokeWidth={1.5}
              />
              <line
                x1={ANKLE.x - 14}
                x2={ANKLE.x + 14}
                y1={ANKLE.y + 12}
                y2={ANKLE.y + 12}
                stroke={C.pinned}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            </g>
            <Joint at={ANKLE} color={C.selected} fill={C.selected} r={5} />
          </Scene>
        )
      }}
    </Stage>
  )
}

/* Motion Trails */

type TrailState = { on: boolean; frame: number }
const SHOULDER = { x: 128, y: 18 }
const SWING = 40
const CYCLE = 24

function armAt(frame: number) {
  const swing = SWING * Math.cos((2 * Math.PI * frame) / CYCLE)
  const elbow = polar(SHOULDER, 44, 90 - swing)
  const wrist = polar(elbow, 38, 90 - swing * 1.25)
  return { elbow, wrist }
}

const TRAIL = Array.from({ length: CYCLE / 2 + 1 }, (_, f) => armAt(f).wrist)
const TRAIL_PATH = TRAIL.map(
  (p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1),
).join('')

async function trailScript(a: Act<TrailState>) {
  await a.wait(500)
  await a.click('trail-button')
  a.put({ on: true })
  await a.move(REST)
  await a.wait(700)
  await tween(a, 3200, (t) => ({ frame: t * CYCLE * 2 }))
  a.put({ frame: 0 })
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
      {(s) => {
        const arm = armAt(s.frame)
        return (
          <Scene overlay={<SceneButton icon="motionTrails" pressed={s.on} name="trail-button" />}>
            <g className="tool-demo-trail" data-show={s.on || undefined}>
              <path d={TRAIL_PATH} pathLength={1} fill="none" stroke={C.trail} strokeWidth={1.5} />
              {TRAIL.map((p, f) => (
                <circle
                  key={f}
                  cx={p.x}
                  cy={p.y}
                  r={f === 0 || f === CYCLE / 2 ? 3 : 1.75}
                  fill={f === 0 || f === CYCLE / 2 ? C.trailKey : C.trail}
                />
              ))}
            </g>
            <Bone from={SHOULDER} to={arm.elbow} />
            <Bone from={arm.elbow} to={arm.wrist} />
            <Joint at={SHOULDER} />
            <Joint at={arm.elbow} />
            <Joint at={arm.wrist} color={C.selected} fill={C.selected} r={5} />
          </Scene>
        )
      }}
    </Stage>
  )
}
