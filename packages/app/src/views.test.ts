import { beforeEach, describe, expect, it } from 'vitest'
import { useUi } from './ui-store.ts'
import {
  handleViewKey,
  leaveNamedView,
  lookFromView,
  setProjection,
  toggleProjection,
  viewCaption,
  viewShortcut,
} from './views.ts'

const settings = () => useUi.getState().viewportSettings
const key = (code: string, extra: Partial<KeyboardEventInit> = {}) =>
  ({
    code,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    repeat: false,
    ...extra,
  }) as KeyboardEvent

beforeEach(() => {
  useUi.getState().setViewportSettings({
    projection: 'perspective',
    projectionAuto: false,
    viewAngle: null,
    viewCamera: null,
  })
})

describe('named views', () => {
  it('look flat, and go back to perspective once the view is turned', () => {
    lookFromView('front')
    expect(settings()).toMatchObject({
      viewAngle: 'front',
      projection: 'orthographic',
      projectionAuto: true,
    })
    leaveNamedView()
    expect(settings()).toMatchObject({
      viewAngle: null,
      projection: 'perspective',
      projectionAuto: false,
    })
  })

  it('stay orthographic after turning when orthographic was chosen first', () => {
    setProjection('orthographic')
    lookFromView('top')
    expect(settings().projectionAuto).toBe(false)
    leaveNamedView()
    expect(settings()).toMatchObject({ viewAngle: null, projection: 'orthographic' })
  })

  it('stop looking through a scene camera', () => {
    useUi.getState().setViewportSettings({ viewCamera: 'cam' })
    lookFromView('right')
    expect(settings().viewCamera).toBeNull()
  })

  it('keep a later choice of orthographic when moving between named views', () => {
    lookFromView('front')
    lookFromView('right')
    expect(settings()).toMatchObject({ viewAngle: 'right', projectionAuto: true })
    toggleProjection()
    expect(settings()).toMatchObject({ projection: 'perspective', projectionAuto: false })
  })
})

describe('number-pad keys', () => {
  it('pick a view, and with Ctrl or Cmd the opposite side', () => {
    expect(handleViewKey(key('Numpad1'))).toBe(true)
    expect(settings().viewAngle).toBe('front')
    expect(handleViewKey(key('Numpad1', { ctrlKey: true }))).toBe(true)
    expect(settings().viewAngle).toBe('back')
    handleViewKey(key('Numpad3', { metaKey: true }))
    expect(settings().viewAngle).toBe('left')
    handleViewKey(key('Numpad7'))
    expect(settings().viewAngle).toBe('top')
  })

  it('switch projection with 5, once per press', () => {
    expect(handleViewKey(key('Numpad5'))).toBe(true)
    expect(settings().projection).toBe('orthographic')
    handleViewKey(key('Numpad5', { repeat: true }))
    expect(settings().projection).toBe('orthographic')
  })

  it('leave other keys alone', () => {
    expect(handleViewKey(key('Digit1'))).toBe(false)
    expect(handleViewKey(key('Numpad1', { altKey: true }))).toBe(false)
    expect(handleViewKey(key('Numpad2'))).toBe(false)
    expect(settings().viewAngle).toBeNull()
  })
})

describe('labels', () => {
  it('name the view and its projection', () => {
    expect(viewCaption('front', 'orthographic')).toBe('Front · Orthographic')
    expect(viewCaption(null, 'perspective')).toBe('Perspective')
    expect(viewShortcut('back', '⌘')).toBe('⌘Num 1')
    expect(viewShortcut('isometric', '⌘')).toBeUndefined()
  })
})
