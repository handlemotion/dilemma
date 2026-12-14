// Build packages/solve/rust to packages/solve/wasm/solve.wasm. Needs Rust with the
// wasm32-unknown-unknown target: rustup target add wasm32-unknown-unknown
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const solve = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'solve')
execFileSync(
  'cargo',
  ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown'],
  // Run inside the crate so cargo reads its .cargo/config.toml.
  { stdio: 'inherit', cwd: join(solve, 'rust') },
)
mkdirSync(join(solve, 'wasm'), { recursive: true })
copyFileSync(
  join(solve, 'rust', 'target', 'wasm32-unknown-unknown', 'release', 'dilemma_solve.wasm'),
  join(solve, 'wasm', 'solve.wasm'),
)
