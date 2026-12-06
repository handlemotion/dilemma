import { describe, expect, it } from 'vitest'
import {
  MIN_VIEW_FRAMES,
  panTimelineView,
  resolveTimelineView,
  resizeTimelineView,
  revealFrame,
  viewAtZoomLevel,
  zoomLevel,
  zoomTimelineView,
} from './timeline-view.ts'

const scene = { start: 0, end: 120 }

describe('timeline view', () => {
  it('shows the whole scene until zoomed', () => {
    expect(resolveTimelineView(scene, null)).toEqual({ start: 0, end: 120 })
    expect(zoomLevel(scene, null)).toBe(0)
  })

  it('zooms around the anchor frame', () => {
    const view = zoomTimelineView(scene, null, 2, 60)
    expect(view).toEqual({ start: 30, end: 90 })
    expect(zoomTimelineView(scene, view, 2, 30)).toEqual({ start: 30, end: 60 })
  })

  it('stops at the closest zoom and fits the scene when zoomed all the way out', () => {
    const close = zoomTimelineView(scene, null, 1000, 60)!
    expect(close.end - close.start).toBe(MIN_VIEW_FRAMES)
    expect(zoomLevel(scene, close)).toBeCloseTo(1)
    expect(zoomTimelineView(scene, close, 0.001, 60)).toBeNull()
  })

  it('keeps a panned view inside the scene', () => {
    const view = { start: 30, end: 90 }
    expect(panTimelineView(scene, view, 100)).toEqual({ start: 60, end: 120 })
    expect(panTimelineView(scene, view, -100)).toEqual({ start: 0, end: 60 })
  })

  it('drags one end of the view and keeps the other', () => {
    const view = { start: 30, end: 90 }
    expect(resizeTimelineView(scene, view, 'start', 50)).toEqual({ start: 50, end: 90 })
    expect(resizeTimelineView(scene, view, 'start', 89)).toEqual({ start: 84, end: 90 })
    expect(resizeTimelineView(scene, view, 'end', 200)).toEqual({ start: 30, end: 120 })
    expect(resizeTimelineView(scene, { start: 0, end: 90 }, 'end', 120)).toBeNull()
  })

  it('pages to a frame that leaves the view', () => {
    const view = { start: 0, end: 30 }
    expect(revealFrame(scene, view, 10)).toBe(view)
    expect(revealFrame(scene, view, 40)).toEqual({ start: 40, end: 70 })
    expect(revealFrame(scene, { start: 60, end: 90 }, 0)).toEqual({ start: 0, end: 30 })
  })

  it('maps the zoom slider to and from the view', () => {
    const view = viewAtZoomLevel(scene, null, 0.5, 0)!
    expect(zoomLevel(scene, view)).toBeCloseTo(0.5)
    expect(view.start).toBe(0)
    expect(viewAtZoomLevel(scene, view, 0, 0)).toBeNull()
  })
})
