import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('./editor.ts', async () => {
  const actual = await vi.importActual<typeof import('./editor.ts')>('./editor.ts')
  return {
    ...actual,
    useEditorState: (select?: (state: ReturnType<typeof actual.editor.getState>) => unknown) => {
      const state = actual.editor.getState()
      return select ? select(state) : state
    },
  }
})

it('renders the dock tabs, the viewport header, and a single workspace toolbar', async () => {
  vi.stubGlobal('window', { dilemma: { platform: 'darwin' }, devicePixelRatio: 1 })
  try {
    const { App } = await import('./app.tsx')
    const markup = renderToStaticMarkup(createElement(App))
    expect(markup.match(/role="toolbar"/g)).toHaveLength(1)
    expect(markup).toContain('id="side-tab-right-outliner"')
    expect(markup).toContain('id="side-tab-right-inspector"')
    expect(markup).toMatch(/<header[^>]*drag-region[^>]*col-span-full[^>]*bg-panel/)
    expect(markup).toMatch(/<main[^>]*row-start-3/)
    expect(markup).toContain('aria-label="Collapse Outliner"')
    expect(markup).toContain('aria-label="Collapse Properties"')
    expect(markup).toContain('aria-label="Resize Outliner and Properties"')
    expect(markup).toContain('aria-label="Resize timeline"')
    expect(markup).not.toContain('aria-label="Move timeline"')
    const toolbarStart = markup.indexOf('role="toolbar"')
    const toolbarEnd = markup.indexOf('<aside', toolbarStart)
    const toolbar = markup.slice(toolbarStart, toolbarEnd)
    expect(toolbar).toContain('row-start-2')
    expect(toolbar).toContain('bg-panel')
    for (const label of [
      'Undo',
      'Redo',
      'Import Character',
      'New Clip',
      'Export Animation',
      'Move',
      'Rotate',
      'Scale',
      'Pose',
      'Pin Effector',
      'Reset Position',
      'Reset Rotation',
      'Reset Selected',
      'Add Contact',
      'Mirror',
      'Copy Pose',
      'Paste Pose',
      'Match World Transform',
      'Tween',
      'Hold Pose',
      'Motion Trails',
    ])
      expect(toolbar).toContain(`aria-label="${label}"`)
    const viewport = markup.slice(markup.indexOf('<main'), markup.indexOf('</main>'))
    expect(viewport).toContain('aria-label="Application menu"')
    for (const label of ['File', 'Edit', 'Timeline']) {
      expect(viewport).toContain(`>${label}</button>`)
    }
    for (const label of [
      'Move viewport',
      'Pan camera',
      'Orbit camera',
      'Frame selection',
      'Lock camera',
      'Camera focus',
      'Viewport guides',
      'Shading mode',
    ])
      expect(viewport).toContain(`aria-label="${label}"`)
    expect(toolbar).not.toContain('aria-label="Camera controls"')
    expect(markup.slice(toolbarEnd)).toContain('aria-label="Playback"')
  } finally {
    vi.unstubAllGlobals()
  }
})
