import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SolveWasm } from '@dilemma/solve'

const here = dirname(fileURLToPath(import.meta.url))
const solve = join(here, '..', '..', 'packages', 'solve')
export const GOLDENS = join(solve, 'goldens')

/** The module `pnpm run build:wasm` built. */
export function loadSolveWasm(): Promise<SolveWasm> {
  return SolveWasm.load(readFileSync(join(solve, 'wasm', 'solve.wasm')))
}

export function readGolden<T>(name: string): T {
  return JSON.parse(readFileSync(join(GOLDENS, `${name}.json`), 'utf8')) as T
}

/** Parity tolerance: wasm and TypeScript agree to this much, absolute (meters, degrees, unitless). */
export const TOLERANCE = 1e-9

/**
 * Parity tolerance for a full pose solve. The body solve differences its reach cost at a 1e-6
 * step, so a last-bit difference in a sin or an atan2 grows about a million times: moving one
 * input of the TypeScript solve by one ulp already moves its own result by 5e-9. Wasm and
 * TypeScript agree to 8e-9 on the fixtures, so 1e-7 leaves room without hiding a real bug.
 */
export const SOLVE_TOLERANCE = 1e-7

/**
 * The first slot where `actual` differs from `expected` by more than `tolerance`, as a message,
 * or null when they match. NaN matches NaN, infinities match themselves.
 */
export function firstMismatch(
  actual: ArrayLike<number>,
  expected: ArrayLike<number>,
  tolerance = TOLERANCE,
): string | null {
  if (actual.length !== expected.length) return `length ${actual.length} != ${expected.length}`
  for (let i = 0; i < actual.length; i++) {
    const a = actual[i]!
    const e = expected[i]!
    if (Number.isNaN(a) && Number.isNaN(e)) continue
    if (a === e) continue
    if (!(Math.abs(a - e) <= tolerance)) return `[${i}] ${a} != ${e} (off by ${Math.abs(a - e)})`
  }
  return null
}
