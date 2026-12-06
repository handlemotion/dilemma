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

it('renders the dock tabs, the viewport header, the workspace toolbar and the timeline bar', async () => {
  vi.stubGlobal('window', { dilemma: { platform: 'darwin' }, devicePixelRatio: 1 })
  try {
    const { App } = await import('./app.tsx')
    const markup = renderToStaticMarkup(createElement(App))
    expect(markup.match(/role="toolbar"/g)).toHaveLength(2)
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
    for (const label of ['Undo', 'Redo', 'Export Animation', 'Move', 'Rotate', 'Scale'])
      expect(toolbar).toContain(`aria-label="${label}"`)
    // Animation tools sit above the timeline, after the crumbs that say where it is.
    const timeline = markup.slice(markup.indexOf('aria-label="Timeline location"'))
    expect(timeline).toMatch(/aria-current="location"[^>]*>SH010</)
    const animation = timeline.slice(timeline.indexOf('aria-label="Animation tools"'))
    for (const label of [
      'Add Animation Layer',
      'Set Key',
      'Pin Effector',
      'Reset Transforms',
      'Add Contact',
      'Mirror',
      'Copy Pose',
      'Paste Pose',
      'Match World Transform',
      'Tween',
      'Hold Pose',
      'Motion Paths',
      'Motion Paths Only',
    ]) {
      expect(animation).toContain(`aria-label="${label}"`)
      expect(toolbar).not.toContain(`aria-label="${label}"`)
    }
    const viewport = markup.slice(markup.indexOf('<main'), markup.indexOf('</main>'))
    expect(viewport).toContain('aria-label="Application menu"')
    for (const label of ['File', 'Edit', 'View', 'Timeline']) {
      expect(viewport).toContain(`>${label}</button>`)
    }
    for (const label of [
      'Move viewport',
      'Lock camera',
      'Camera focus',
      'Viewport guides',
      'Shading mode',
    ])
      expect(viewport).toContain(`aria-label="${label}"`)
    // The view moves by hand in the viewport, so the bar has no pan, orbit or frame buttons.
    for (const label of ['Pan camera', 'Orbit camera', 'Frame selection'])
      expect(viewport).not.toContain(`aria-label="${label}"`)
    expect(toolbar).not.toContain('aria-label="Camera controls"')
    expect(markup.slice(toolbarEnd)).toContain('aria-label="Playback"')
  } finally {
    vi.unstubAllGlobals()
  }
})
