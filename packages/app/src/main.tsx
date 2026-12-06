import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { restoreBrowserWorkspace } from './browser-session.ts'
import './styles.css'

if (new URLSearchParams(location.search).get('example') === 'motion') {
  const { openMotionExample } = await import('./motion-example.ts')
  openMotionExample()
} else await restoreBrowserWorkspace()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
