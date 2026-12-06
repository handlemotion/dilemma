import { Icon3dPackage } from '@central-icons-react/round-filled-radius-1-stroke-1.5/Icon3dPackage'
import { Icon3dSphere } from '@central-icons-react/round-filled-radius-1-stroke-1.5/Icon3dSphere'
import { IconAddKeyframe } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconAddKeyframe'
import { IconAnimatePath } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconAnimatePath'
import { IconArrowOutOfBox } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowOutOfBox'
import { IconArrowRotateCounterClockwise } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowRotateCounterClockwise'
import { IconArrowRotatePoint } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowRotatePoint'
import { IconArrowShareLeft } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowShareLeft'
import { IconArrowShareRight } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowShareRight'
import { IconArrowsAllSides } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconArrowsAllSides'
import { IconBezier } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconBezier'
import { IconBezierCurves } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconBezierCurves'
import { IconBezierRemove } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconBezierRemove'
import { IconBranch } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconBranch'
import { IconClapboard } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconClapboard'
import { IconClipboard } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconClipboard'
import { IconExpand } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconExpand'
import { IconFootsteps } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconFootsteps'
import { IconGlobe } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconGlobe'
import { IconHistory } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconHistory'
import { IconKeyframe } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconKeyframe'
import { IconPin } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconPin'
import { IconRecKeyframe2 } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconRecKeyframe2'
import { IconRemoveKeyframe } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconRemoveKeyframe'
import { IconResize } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconResize'
import { IconSplit } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconSplit'
import { IconSquareBehindSquare2 } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconSquareBehindSquare2'
import { IconTarget } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconTarget'
import { IconUserAddRight } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconUserAddRight'
import { IconVideoTimeline } from '@central-icons-react/round-filled-radius-1-stroke-1.5/IconVideoTimeline'

const glyphs = {
  undo: IconArrowShareLeft,
  redo: IconArrowShareRight,
  cube: Icon3dPackage,
  sphere: Icon3dSphere,
  move: IconArrowsAllSides,
  rotate: IconArrowRotatePoint,
  scale: IconResize,
  pose: IconBezier,
  pinEffector: IconPin,
  importCharacter: IconUserAddRight,
  newClip: IconClapboard,
  rigMapping: IconBranch,
  exportAnimation: IconArrowOutOfBox,
  setKey: IconAddKeyframe,
  keysView: IconVideoTimeline,
  curvesView: IconBezierCurves,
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

export type ActionIconName = keyof typeof glyphs

export function ActionIcon({ name, size = 20 }: { name: ActionIconName; size?: number }) {
  const Glyph = glyphs[name]
  return <Glyph size={size} ariaHidden focusable="false" />
}
