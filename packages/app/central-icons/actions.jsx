import { Icon3dBoxTop } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/Icon3dBoxTop'
import { Icon3dSphere } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/Icon3dSphere'
import { IconAddKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconAddKeyframe'
import { IconAnimatePath } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconAnimatePath'
import { IconArrowOutOfBox } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowOutOfBox'
import { IconArrowRedoDown } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowRedoDown'
import { IconArrowRotateClockwise } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowRotateClockwise'
import { IconArrowUndoUp } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowUndoUp'
import { IconArrowsAllSides } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowsAllSides'
import { IconBezierCurves } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconBezierCurves'
import { IconBranchSimple } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconBranchSimple'
import { IconClipboard2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconClipboard2'
import { IconCrossSmall } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconCrossSmall'
import { IconEnter } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconEnter'
import { IconEraserSimple } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconEraserSimple'
import { IconExpand45 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconExpand45'
import { IconExpandSimple } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconExpandSimple'
import { IconFootsteps } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconFootsteps'
import { IconGlobe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconGlobe'
import { IconKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconKeyframe'
import { IconLayersTwo } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconLayersTwo'
import { IconPin2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconPin2'
import { IconPlusSmall } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconPlusSmall'
import { IconRemoveKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconRemoveKeyframe'
import { IconScissors2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconScissors2'
import { IconSplit } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconSplit'
import { IconSquareBehindSquare2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconSquareBehindSquare2'
import { IconTrashCanSimple } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconTrashCanSimple'
import { ActionIcon as BuiltinIcon } from '../src/icons/builtin-actions.tsx'

const glyphs = {
  undo: IconArrowUndoUp,
  redo: IconArrowRedoDown,
  cube: Icon3dBoxTop,
  sphere: Icon3dSphere,
  move: IconArrowsAllSides,
  rotate: IconArrowRotateClockwise,
  scale: IconExpand45,
  pinEffector: IconPin2,
  newClip: IconLayersTwo,
  rigMapping: IconBranchSimple,
  exportAnimation: IconArrowOutOfBox,
  setKey: IconAddKeyframe,
  deleteKey: IconRemoveKeyframe,
  holdPose: IconKeyframe,
  fitCurves: IconExpandSimple,
  resetTransforms: IconEraserSimple,
  mirrorPose: IconSplit,
  copyPose: IconSquareBehindSquare2,
  pastePose: IconClipboard2,
  matchWorld: IconGlobe,
  addContact: IconFootsteps,
  removeContact: IconCrossSmall,
  addChain: IconPlusSmall,
  removeChain: IconTrashCanSimple,
  motionTrails: IconAnimatePath,
  motionPathView: IconBezierCurves,
  splitShot: IconScissors2,
  deleteShot: IconTrashCanSimple,
  openShot: IconEnter,
}

/** @type {typeof import('../src/icons/builtin-actions.tsx').ActionIcon} */
export function ActionIcon({ name, size = 20 }) {
  const Glyph = glyphs[name]
  // Glyphs the licensed set has no match for keep the built-in drawing.
  if (!Glyph) return <BuiltinIcon name={name} size={size} />
  return <Glyph size={size} ariaHidden focusable="false" />
}
