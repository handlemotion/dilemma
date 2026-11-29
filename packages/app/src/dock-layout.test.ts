import { describe, expect, it } from 'vitest'
import { defaultDockLayout, dockPanelSlots, movePanel, type DockLayout } from './dock-layout.ts'

const separateDocks: DockLayout = {
  left: { panels: ['outliner'], active: 'outliner' },
  right: { panels: ['inspector'], active: 'inspector' },
}

describe('side dock layout', () => {
  it('opens with Outliner above Properties in the right dock', () => {
    expect(defaultDockLayout.left.panels).toEqual([])
    expect(defaultDockLayout.right.panels).toEqual(['outliner', 'inspector'])
  })

  it('swaps separate docks when a grip is dropped at the outer edge', () => {
    const swapped = movePanel(separateDocks, 'outliner', 'right', 'swap')
    expect(swapped).toEqual({
      left: { panels: ['inspector'], active: 'inspector' },
      right: { panels: ['outliner'], active: 'outliner' },
    })
  })

  it('detaches a panel and restores the stack with Outliner first when docked again', () => {
    const detached = movePanel(defaultDockLayout, 'outliner', 'left', 'stack')
    expect(detached).toEqual(separateDocks)
    expect(movePanel(detached, 'outliner', 'right', 'stack')).toEqual(defaultDockLayout)
  })

  it('reorders a stack without removing either panel', () => {
    expect(movePanel(defaultDockLayout, 'outliner', 'right', 'reorder').right).toEqual({
      panels: ['inspector', 'outliner'],
      active: 'outliner',
    })
  })

  it('keeps a resized share with Outliner when the stack is reordered', () => {
    const [top, bottom] = dockPanelSlots(['outliner', 'inspector'], {}, 0.75)
    expect(top?.height).toContain('75%')
    expect(bottom?.top).toBe(top?.height)
    const [reordered] = dockPanelSlots(['inspector', 'outliner'], {}, 0.75)
    expect(reordered?.height).toContain('25%')
  })

  it('fits a collapsed panel to its header and gives each seam one border', () => {
    const [outliner, inspector] = dockPanelSlots(['outliner', 'inspector'], { outliner: true })
    expect(outliner?.height).toBe('min(32px, 50%)')
    expect(inspector).toMatchObject({ top: outliner?.height, seamAbove: false })

    const [upper, lower] = dockPanelSlots(['outliner', 'inspector'], { inspector: true })
    expect(lower).toMatchObject({
      top: upper?.height,
      height: 'min(32px, 50%)',
      seamAbove: true,
      endsAtFooter: true,
    })
  })
})
