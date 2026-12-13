// Prints one version's notes from the app's changelog, for its GitHub release, or with --title its title.
import { readFileSync } from 'node:fs'
import { notesOf, titleOf } from './changelog.ts'

const args = process.argv.slice(2)
const title = args.includes('--title')
const version = args.find((arg) => !arg.startsWith('--'))
if (!version) throw new Error('Pass the version.')
const markdown = readFileSync(new URL('../packages/app/CHANGELOG.md', import.meta.url), 'utf8')
const text = title ? titleOf(markdown, version) : notesOf(markdown, version)
if (text === undefined) throw new Error(`The changelog has no section for ${version}.`)
console.log(text)
