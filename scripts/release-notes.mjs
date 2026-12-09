// Prints one version's section of the app's changelog, for its GitHub release.
import { readFileSync } from 'node:fs'

const version = process.argv[2]
if (!version) throw new Error('Pass the version.')
const lines = readFileSync(new URL('../packages/app/CHANGELOG.md', import.meta.url), 'utf8').split(
  '\n',
)
const start = lines.indexOf(`## ${version}`)
if (start < 0) throw new Error(`The changelog has no section for ${version}.`)
const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
console.log(
  lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim(),
)
