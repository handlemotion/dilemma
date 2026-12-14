import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { protectWork } from './actions.ts'
import { App } from './app.tsx'
import { restoreBrowserWorkspace } from './browser-session.ts'
import { startSolver } from './solve-client.ts'
import './styles.css'

// Dilemma is an app, not a page: a pinch, Ctrl and scroll, or Cmd and plus never zooms the
// whole window. Panels that zoom, like the timeline and the viewport, handle these themselves.
addEventListener('wheel', (event) => event.ctrlKey && event.preventDefault(), { passive: false })
addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && ['=', '+', '-', '_', '0'].includes(event.key))
    event.preventDefault()
})
// Nor does it show the browser's or the system's context menu. Menus of our own still open:
// their handlers run before this one.
addEventListener('contextmenu', (event) => event.preventDefault())
for (const type of ['gesturestart', 'gesturechange'])
  addEventListener(type, (e) => e.preventDefault())

await startSolver()

if (new URLSearchParams(location.search).get('example') === 'motion') {
  const { openMotionExample } = await import('./motion-example.ts')
  openMotionExample()
} else await restoreBrowserWorkspace()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
void protectWork()
