// Applies the pending changesets, then gives the app its calendar version, vYEAR.MAJOR.BATCH.
// A patch changeset is a routine release and bumps BATCH, a minor one bumps MAJOR and resets BATCH, and
// the first release of a new UTC year opens it at YEAR.0.1, or YEAR.1.0 when the release is a major one.
// The new section gets plain group headings and a title on the line under its version, built from the changes'
// headlines (scripts/changelog.ts). Edit that line in the release pull request to name the release yourself.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { titleOf, titleRelease } from './changelog.ts'

const manifest = new URL('../packages/app/package.json', import.meta.url)
const changelog = new URL('../packages/app/CHANGELOG.md', import.meta.url)
const read = () => JSON.parse(readFileSync(manifest, 'utf8'))
const parse = (version) => {
  const match = /^(\d{4})\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`${version} is not a YEAR.MAJOR.BATCH version.`)
  return match.slice(1).map(Number)
}

const before = read().version
// The bin directly: `pnpm exec` would first check the workspace against the version this edits.
execFileSync(new URL('../node_modules/.bin/changeset', import.meta.url).pathname, ['version'], {
  stdio: 'inherit',
})
const after = read().version
if (after === before) process.exit(0)

const [year, major] = parse(before)
const [nextYear, nextMajor] = parse(after)
if (nextYear !== year)
  throw new Error('Dilemma changesets are patch or minor. The year changes on its own.')
const today = new Date().getUTCFullYear()
if (year > today) throw new Error(`${before} is dated after ${today}.`)
const version =
  year < today ? `${today}.${nextMajor > major ? 1 : 0}.${nextMajor > major ? 0 : 1}` : after

if (version !== after) {
  const app = read()
  app.version = version
  writeFileSync(manifest, JSON.stringify(app, null, 2) + '\n')
}
// Plain headings for people who use the app, not package bump names.
const markdown = titleRelease(
  readFileSync(changelog, 'utf8')
    .replace(`## ${after}`, `## ${version}`)
    .replaceAll('### Major Changes', '### New')
    .replaceAll('### Minor Changes', '### New')
    .replaceAll('### Patch Changes', '### Improved and fixed'),
  version,
)
writeFileSync(changelog, markdown)
console.log(`Dilemma ${version}: ${titleOf(markdown, version) ?? ''}`)
