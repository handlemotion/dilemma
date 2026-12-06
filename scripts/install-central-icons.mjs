import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = new URL('../packages/app/central-icons/', import.meta.url)
const ready = new URL('node_modules/.licensed', dir)

if (process.env.CENTRAL_LICENSE_KEY) {
  rmSync(ready, { force: true })
  const install = spawnSync('pnpm', ['install', '--frozen-lockfile'], {
    cwd: fileURLToPath(dir),
    stdio: 'inherit',
  })
  if (install.error) throw install.error
  if (install.status !== 0) process.exit(install.status ?? 1)
  writeFileSync(ready, '')
}
