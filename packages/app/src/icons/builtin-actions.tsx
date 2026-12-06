import { Icon } from './central.tsx'

const glyphs = {
  undo: <Icon name="undo" size={20} />,
  redo: <Icon name="redo" size={20} />,
  cube: <path d="m10 1.7 7.3 4.2v8.2L10 18.3l-7.3-4.2V5.9Zm-7.3 4.2L10 10.1l7.3-4.2M10 10.1v8.2" />,
  sphere: (
    <>
      <circle cx="10" cy="10" r="8" />
      <ellipse cx="10" cy="10" rx="3.5" ry="8" />
      <path d="M2 10q8 4 16 0" />
    </>
  ),
  move: (
    <path d="M10 2.5v15M2.5 10h15M7.5 5 10 2.5 12.5 5M7.5 15l2.5 2.5 2.5-2.5M5 7.5 2.5 10 5 12.5M15 7.5l2.5 2.5-2.5 2.5" />
  ),
  rotate: <path d="M16 7a6.5 6.5 0 1 0 .4 5M16 3v4h-4" />,
  scale: <path d="m3.5 16.5 13-13M3.5 11.5v5h5M11.5 3.5h5v5" />,
  pose: (
    <>
      <path d="m4.5 14.5 5-9 6 5" />
      <circle cx="4.5" cy="14.5" r="2" />
      <circle cx="9.5" cy="5.5" r="2" />
      <rect x="13.5" y="8.5" width="4" height="4" rx="0.75" />
    </>
  ),
  pinEffector: <path d="M10 13v4.5M7.25 3h5.5v4.6l2.15 3.7V13H5.1v-1.7l2.15-3.7Z" />,
  importCharacter: (
    <>
      <circle cx="6.5" cy="6" r="2.5" />
      <path d="M2.5 16v-2a4 4 0 0 1 8 0v2h-8Z" />
      <path d="M18 9h-5m2.5-2.5L13 9l2.5 2.5" />
    </>
  ),
  newClip: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <path d="M7 4v12m3-6h4m-2-2v4" />
    </>
  ),
  rigMapping: (
    <>
      <path d="M10 5v5m-5 5v-5h10v5" />
      <circle cx="10" cy="4.5" r="2" />
      <circle cx="5" cy="15.5" r="2" />
      <circle cx="15" cy="15.5" r="2" />
    </>
  ),
  exportAnimation: (
    <>
      <path d="M3 13v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />
      <path d="M10 13V4M6 8l4-4 4 4" />
    </>
  ),
  setKey: (
    <>
      <path d="m7 5.5 4.5 4.5-4.5 4.5L2.5 10 7 5.5Z" />
      <path d="M13 6h4m-2-2v4" />
    </>
  ),
  deleteKey: (
    <>
      <path d="m7 5.5 4.5 4.5L7 14.5 2.5 10 7 5.5Z" />
      <path d="M13 6h4" />
    </>
  ),
  fitCurves: <path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4m3.5-.5c3.5 0 3.5-5 7-5" />,
  resetTransforms: (
    <>
      <path d="M8.6 16.25 3.7 11.35a1.25 1.25 0 0 1 0-1.77l6.6-6.6a1.25 1.25 0 0 1 1.77 0l4.9 4.9a1.25 1.25 0 0 1 0 1.77l-6.6 6.6Z" />
      <path d="m7 6.3 6.7 6.7M10.4 16.25h6" />
    </>
  ),
  mirrorPose: (
    <>
      <path d="M10 3v2.5m0 3.25v2.5m0 3.25V17" />
      <path d="M6.5 6.75v6.5H3l3.5-6.5Zm7 0v6.5H17l-3.5-6.5Z" />
    </>
  ),
  copyPose: (
    <>
      <path d="M3.75 12.75V5A1.25 1.25 0 0 1 5 3.75h7.75" />
      <rect x="7.25" y="7.25" width="9" height="9" rx="1.25" />
      <path d="m11.75 9.75 2 2-2 2-2-2 2-2Z" />
    </>
  ),
  pastePose: (
    <>
      <path d="M7.25 5.75H5.5a1 1 0 0 0-1 1V16a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6.75a1 1 0 0 0-1-1h-1.75" />
      <rect x="7.25" y="3.25" width="5.5" height="3.5" rx="1" />
      <path d="m10 9 2.75 2.75L10 14.5l-2.75-2.75L10 9Z" />
    </>
  ),
  matchWorld: (
    <>
      <path d="M3.5 10.25h7.25m-2.25-2.5 2.5 2.5-2.5 2.5" />
      <path d="M6 5.5a6.25 6.25 0 1 1 0 9.5m4.25-11c2.5 1.25 3.5 3.25 3.5 6.25s-1 5-3.5 6.25" />
    </>
  ),
  tween: (
    <>
      <path d="m4.25 7 3 3-3 3-3-3 3-3Zm11.5 0 3 3-3 3-3-3 3-3Z" />
      <path d="m10 8 2 2-2 2-2-2 2-2Z" />
    </>
  ),
  holdPose: (
    <>
      <path d="m5 6.25 3.75 3.75L5 13.75 1.25 10 5 6.25Z" />
      <path d="M10.5 10h5m.75-3.75v7.5" />
    </>
  ),
  addContact: (
    <>
      <path d="M3.25 15.25h13.5m-12-4.75a4.75 4.75 0 0 1 4.75-4.75m2.25 4.75h5m-2.5-2.5v5" />
      <circle cx="4.75" cy="12.25" r="1.75" />
    </>
  ),
  removeContact: <path d="m6 6 8 8m0-8-8 8" />,
  addChain: (
    <>
      <path d="m3.75 15.5 3-4 3.5-1.5 2-3.5" />
      <circle cx="3.75" cy="15.5" r="1.25" />
      <circle cx="10.25" cy="10" r="1.25" />
      <path d="M13 13.5h5m-2.5-2.5v5" />
    </>
  ),
  removeChain: <path d="M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 11h8.4l.8-11M8.5 9v4.5m3-4.5v4.5" />,
  splitShot: (
    <>
      <circle cx="5.5" cy="5.5" r="2.5" />
      <circle cx="5.5" cy="14.5" r="2.5" />
      <path d="M7.5 7 17 14M7.5 13 17 6" />
    </>
  ),
  deleteShot: <path d="M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 11h8.4l.8-11M8.5 9v4.5M11.5 9v4.5" />,
  openShot: <path d="M16 4v6a2 2 0 0 1-2 2H4m3.5-3.5L4 12l3.5 3.5" />,
  motionTrails: (
    <>
      <path d="M3.5 14.75c1.25-7.5 3.75-9.5 6.5-6.75 2.25 2.25 4.75 4 6.5-3.5" />
      <circle cx="3.5" cy="14.75" r="1.75" />
      <circle cx="10" cy="8" r="1.75" />
      <circle cx="16.5" cy="4.5" r="1.75" />
    </>
  ),
  motionPathView: (
    <>
      <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
      <rect x="4.75" y="5.75" width="5.5" height="3.75" rx="0.75" />
      <path d="M6.25 14c2-.5 3.25-1.75 4.75-3.5s2.5-2.25 4-2.25" />
      <circle cx="11" cy="10.5" r="1" />
    </>
  ),
}

export type ActionIconName = keyof typeof glyphs

export function ActionIcon({ name, size = 20 }: { name: ActionIconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyphs[name]}
    </svg>
  )
}
