import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'
import { defaultClientConditions, defineConfig } from 'vite'

const licensedIcons = existsSync(new URL('./central-icons/node_modules/.licensed', import.meta.url))

export default defineConfig({
  root: 'src',
  resolve: {
    dedupe: ['react', 'react-dom'],
    conditions: [...defaultClientConditions, ...(licensedIcons ? ['central-licensed'] : [])],
  },
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist/renderer', emptyOutDir: true, target: 'chrome140' },
  server: { port: 5199, strictPort: false },
})
