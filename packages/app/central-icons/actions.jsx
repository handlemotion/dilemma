import { Icon3dBoxTop } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/Icon3dBoxTop'
import { Icon3dSphere } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/Icon3dSphere'
import { IconAddKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconAddKeyframe'
import { IconAnimatePath } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconAnimatePath'
import { IconArrowOutOfBox } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowOutOfBox'
import { IconArrowRotateClockwise } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowRotateClockwise'
import { IconArrowShareLeft } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowShareLeft'
import { IconArrowShareRight } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowShareRight'
import { IconArrowsAllSides } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconArrowsAllSides'
import { IconBezier } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconBezier'
import { IconBezierRemove } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconBezierRemove'
import { IconBranch } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconBranch'
import { IconClapboard } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconClapboard'
import { IconClipboard } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconClipboard'
import { IconEraser } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconEraser'
import { IconExpand } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconExpand'
import { IconFootsteps } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconFootsteps'
import { IconGlobe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconGlobe'
import { IconKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconKeyframe'
import { IconPin } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconPin'
import { IconRecKeyframe2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconRecKeyframe2'
import { IconRemoveKeyframe } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconRemoveKeyframe'
import { IconExpand45 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconExpand45'
import { IconSplit } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconSplit'
import { IconSquareBehindSquare2 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconSquareBehindSquare2'
import { IconEnter } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconEnter'
import { IconScissors1 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconScissors1'
import { IconTrashCan } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconTrashCan'
import { IconUserAddRight } from '@central-icons-react/round-outlined-radius-3-stroke-1.5/IconUserAddRight'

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
  resetTransforms: IconEraser,
  mirrorPose: IconSplit,
  copyPose: IconSquareBehindSquare2,
  pastePose: IconClipboard,
  matchWorld: IconGlobe,
  tween: IconRecKeyframe2,
  holdPose: IconKeyframe,
  addContact: IconFootsteps,
  removeContact: IconBezierRemove,
  addChain: IconBranch,
  removeChain: IconTrashCan,
  motionTrails: IconAnimatePath,
  motionPathView: IconSquareBehindSquare2,
  splitShot: IconScissors1,
  deleteShot: IconTrashCan,
  openShot: IconEnter,
}

/** @type {typeof import('../src/icons/builtin-actions.tsx').ActionIcon} */
export function ActionIcon({ name, size = 20 }) {
  const Glyph = glyphs[name]
  return <Glyph size={size} ariaHidden focusable="false" />
}
