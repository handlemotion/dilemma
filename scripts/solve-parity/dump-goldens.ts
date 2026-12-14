// pnpm run goldens: write every case in cases.ts to packages/solve/goldens.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cases } from './cases.ts'
import { GOLDENS } from './parity.ts'

mkdirSync(GOLDENS, { recursive: true })
for (const [name, make] of Object.entries(cases)) {
  writeFileSync(join(GOLDENS, `${name}.json`), JSON.stringify(make()) + '\n')
  console.log(name)
}
