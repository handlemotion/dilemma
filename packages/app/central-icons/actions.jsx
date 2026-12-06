import { Icon3dBoxTop } from '@central-icons-react/round-outlined-radius-3-stroke-1/Icon3dBoxTop'
import { Icon3dSphere } from '@central-icons-react/round-outlined-radius-3-stroke-1/Icon3dSphere'
import { IconAddKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconAddKeyframe'
import { IconAnimatePath } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconAnimatePath'
import { IconArrowOutOfBox } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowOutOfBox'
import { IconArrowRotateCounterClockwise } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowRotateCounterClockwise'
import { IconArrowRotateClockwise } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowRotateClockwise'
import { IconArrowShareLeft } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowShareLeft'
import { IconArrowShareRight } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowShareRight'
import { IconArrowsAllSides } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconArrowsAllSides'
import { IconBezier } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconBezier'
import { IconBezierRemove } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconBezierRemove'
import { IconBranch } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconBranch'
import { IconClapboard } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconClapboard'
import { IconClipboard } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconClipboard'
import { IconExpand } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconExpand'
import { IconFootsteps } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconFootsteps'
import { IconGlobe } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconGlobe'
import { IconHistory } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconHistory'
import { IconKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconKeyframe'
import { IconPin } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconPin'
import { IconRecKeyframe2 } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconRecKeyframe2'
import { IconRemoveKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconRemoveKeyframe'
import { IconExpand45 } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconExpand45'
import { IconSplit } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconSplit'
import { IconSquareBehindSquare2 } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconSquareBehindSquare2'
import { IconTarget } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconTarget'
import { IconUserAddRight } from '@central-icons-react/round-outlined-radius-3-stroke-1/IconUserAddRight'

const glyphs = {
  undo: IconArrowShareLeft,
  redo: IconArrowShareRight,
  cube: Icon3dBoxTop,
  sphere: Icon3dSphere,
  move: IconArrowsAllSides,
  rotate: IconArrowRotateClockwise,
  scale: IconExpand45,
  pose: IconBezier,
  pinEffector: IconPin,
  importCharacter: IconUserAddRight,
  newClip: IconClapboard,
  rigMapping: IconBranch,
  exportAnimation: IconArrowOutOfBox,
  setKey: IconAddKeyframe,
  deleteKey: IconRemoveKeyframe,
  fitCurves: IconExpand,
  resetPosition: IconTarget,
  resetRotation: IconArrowRotateCounterClockwise,
  resetSelected: IconHistory,
  mirrorPose: IconSplit,
  copyPose: IconSquareBehindSquare2,
  pastePose: IconClipboard,
  matchWorld: IconGlobe,
  tween: IconRecKeyframe2,
  holdPose: IconKeyframe,
  addContact: IconFootsteps,
  removeContact: IconBezierRemove,
  motionTrails: IconAnimatePath,
}

/** @type {typeof import('../src/icons/builtin-actions.tsx').ActionIcon} */
export function ActionIcon({ name, size = 20 }) {
  const Glyph = glyphs[name]
  return <Glyph size={size} ariaHidden focusable="false" />
}
