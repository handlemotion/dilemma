import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const builtin = read('./builtin-actions.tsx')
const licensed = read('../../central-icons/actions.jsx')
const central = new URL('../../central-icons/node_modules/', import.meta.url)
const installed = existsSync(new URL('.licensed', central))

/** The action names the built-in set draws, from its glyph tables. */
const actions = [...builtin.matchAll(/^ {2}(\w+): [(\w]/gm)].map((match) => match[1]!)
/** Each action the licensed set draws with a Central icon. */
const mapped = new Map(
  [...licensed.matchAll(/^ {2}(\w+): (Icon\w+),$/gm)].map((match) => [match[1]!, match[2]!]),
)

describe('toolbar icons', () => {
  it('draw every action with a Central icon in the licensed build', () => {
    expect(actions.length).toBeGreaterThan(30)
    expect(actions.filter((name) => !mapped.has(name))).toEqual([])
  })

  it.runIf(installed)('name only icons Central publishes', () => {
    const imports = [...licensed.matchAll(/from '(@central-icons-react\/[^']+)'/g)].map(
      (match) => match[1]!,
    )
    const missing = imports.filter(
      (specifier) =>
        !['', '.js', '.mjs', '.cjs'].some((ending) =>
          existsSync(new URL(`${specifier}${ending}`, central)),
        ),
    )
    expect(missing).toEqual([])
  })
})
