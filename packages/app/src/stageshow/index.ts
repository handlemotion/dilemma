// A subset of the Stageshow kit (MIT, Copyright (c) 2026 Benji Taylor; see
// licenses/stageshow.txt at the repo root): the stage, its script API and the cursor, for the
// animated tooltip demos. Changed: typing fixes for this repo's stricter
// compiler options, and moves and drags use the travel curve.
export { Stage } from './stage'
export { bezier } from './ease'
export type { StageProps, Play } from './stage'
export type { Act, Script } from './act'
export type { Point, Rect, Target } from './measure'
export type { CursorKind, CursorStyle } from './cursor'
