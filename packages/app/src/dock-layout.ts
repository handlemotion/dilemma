export type DockPanel = 'outliner' | 'inspector'
export type DockSide = 'left' | 'right'
export type DockDrop = 'stack' | 'swap' | 'reorder'
export type ViewportPosition = DockSide | 'center'
export type WorkspaceDrag = DockPanel | 'viewport'

interface Dock {
  panels: readonly DockPanel[]
  active: DockPanel | null
}

export type DockLayout = Record<DockSide, Dock>

export const DOCK_HEADER_HEIGHT = 32
export const MIN_DOCK_PANE_HEIGHT = 64

export const panelTitles: Record<DockPanel, string> = {
  outliner: 'Outliner',
  inspector: 'Properties',
}

export const defaultDockLayout: DockLayout = {
  left: { panels: [], active: null },
  right: { panels: ['outliner', 'inspector'], active: 'outliner' },
}

export function dockSide(layout: DockLayout, panel: DockPanel): DockSide {
  return layout.left.panels.includes(panel) ? 'left' : 'right'
}

export function dockBeforeViewport(side: DockSide, position: ViewportPosition): boolean {
  return position === 'right' || (position === 'center' && side === 'left')
}

/** The pane and its side tab share the same slot. Collapsed slots keep the header. */
export function dockPanelSlots(
  panels: readonly DockPanel[],
  collapsed: Partial<Record<DockPanel, boolean>>,
  outlinerShare = 0.5,
) {
  const [first, second] = panels
  if (!first) return []
  const topSlot = {
    panel: first,
    top: '0px',
    height: '100%',
    seamAbove: false,
    endsAtFooter: false,
  }
  if (!second) return [topSlot]
  const compact = `min(${DOCK_HEADER_HEIGHT}px, 50%)`
  const share = first === 'outliner' ? outlinerShare : 1 - outlinerShare
  const min = `${MIN_DOCK_PANE_HEIGHT}px`
  const split = `clamp(min(${min}, 50%), ${share * 100}%, max(50%, calc(100% - ${min})))`
  const firstHeight = collapsed[first]
    ? compact
    : collapsed[second]
      ? `calc(100% - ${compact})`
      : split

  return [
    { ...topSlot, height: firstHeight },
    {
      panel: second,
      top: firstHeight,
      height: collapsed[second] ? compact : `calc(100% - ${firstHeight})`,
      seamAbove: !collapsed[first],
      endsAtFooter: Boolean(collapsed[second] && !collapsed[first]),
    },
  ]
}

export function movePanel(
  layout: DockLayout,
  panel: DockPanel,
  to: DockSide,
  drop: DockDrop,
): DockLayout {
  const from = dockSide(layout, panel)
  const source = layout[from]
  if (from === to) {
    if (drop !== 'reorder' || source.panels.length < 2) return layout
    return { ...layout, [from]: { ...source, panels: source.panels.toReversed(), active: panel } }
  }

  const target = layout[to]
  if (drop === 'swap' && target.panels.length) {
    return { ...layout, [from]: target, [to]: { ...source, active: panel } }
  }

  const remaining = source.panels.filter((value) => value !== panel)
  const panels = panel === 'outliner' ? [panel, ...target.panels] : [...target.panels, panel]
  return {
    ...layout,
    [from]: { panels: remaining, active: remaining[0] ?? null },
    [to]: { panels, active: panel },
  }
}
