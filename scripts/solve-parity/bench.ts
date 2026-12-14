// pnpm run bench:solve [filter]: median ms per run, TypeScript against wasm, per case.
import { cases } from './bench-cases.ts'

/** Median time of one `run()` in ms over batches, after a warm-up. */
export function medianMs(run: () => void, heavy = false): number {
  const [warmup, batches, size] = heavy ? [5, 15, 1] : [200, 31, 20]
  for (let i = 0; i < warmup; i++) run()
  const times: number[] = []
  for (let b = 0; b < batches; b++) {
    const start = performance.now()
    for (let i = 0; i < size; i++) run()
    times.push((performance.now() - start) / size)
  }
  return times.toSorted((a, b) => a - b)[times.length >> 1]!
}

const filter = process.argv[2]
const rows: Record<string, { ts: string; wasm: string; speedup: string }> = {}
for (const bench of await cases()) {
  if (filter && !bench.name.includes(filter)) continue
  const ts = medianMs(bench.ts, bench.heavy)
  const wasm = bench.wasm ? medianMs(bench.wasm, bench.heavy) : null
  rows[bench.name] = {
    ts: ts.toFixed(4),
    wasm: wasm === null ? '-' : wasm.toFixed(4),
    speedup: wasm === null ? '-' : (ts / wasm).toFixed(2) + 'x',
  }
}
console.log('median ms per run')
console.table(rows)
