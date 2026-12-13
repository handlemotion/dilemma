import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  changelogEntry,
  checkSummary,
  notesOf,
  releaseTitle,
  splitSummary,
  titleOf,
  titleRelease,
} from './changelog.ts'

const changesets = path.resolve(import.meta.dirname, '../.changeset')

describe('pending changesets', () => {
  const files = readdirSync(changesets).filter(
    (file) => file.endsWith('.md') && file !== 'README.md',
  )
  it.each(files.length > 0 ? files : ['(none)'])('%s follows the release notes rule', (file) => {
    if (file === '(none)') return
    const text = readFileSync(path.join(changesets, file), 'utf8')
    const summary = text.replace(/^---\n[\s\S]*?\n---\n/, '')
    expect(checkSummary(summary)).toEqual([])
  })
})

describe('splitSummary', () => {
  it('reads the pull request, title, sentences and headline', () => {
    expect(
      splitSummary(
        'pr: #91\n\nFingers wrap around objects\n\nPick the fingers and use Wrap Around Object.\n\nHeadline: wrapping and collisions\n',
      ),
    ).toEqual({
      pr: '91',
      title: 'Fingers wrap around objects',
      body: 'Pick the fingers and use Wrap Around Object.',
      headline: 'wrapping and collisions',
    })
  })

  it('works without a pull request or headline', () => {
    expect(splitSummary('Faster posing\n\nDragging a hand solves twice as fast.')).toEqual({
      title: 'Faster posing',
      body: 'Dragging a hand solves twice as fast.',
    })
  })
})

describe('changelogEntry', () => {
  it('bolds the title, hides the headline and indents the sentences', () => {
    const summary = splitSummary(
      'Weight painting\n\nPaint how each joint moves the mesh.\n\nHeadline: Weight painting',
    )
    expect(changelogEntry(summary, '([#9](https://example.com/9))')).toBe(
      '\n\n- **Weight painting** <!-- headline: Weight painting -->\n\n  Paint how each joint moves the mesh. ([#9](https://example.com/9))\n',
    )
  })
})

const section = `## 2026.2.0

### New

- **Paint weights on any mesh** <!-- headline: Introduces weight painting -->

  Paint how much each joint moves the mesh.

- **Fingers wrap around objects** <!-- headline: wrapping and collisions -->

  Pick the fingers and use Wrap Around Object.

### Improved and fixed

- **Posing is twice as fast** <!-- headline: performance improvements -->

  Dragging a hand solves in half the time.

- **Keys stay put after undo**

  Undoing a drag puts every key back.
`

describe('release titles', () => {
  it('joins the headlines, new features first', () => {
    expect(releaseTitle(section, 100)).toBe(
      'Introduces weight painting, wrapping and collisions, performance improvements',
    )
    expect(releaseTitle(section, 60)).toBe('Introduces weight painting, wrapping and collisions')
  })

  it('uses fix headlines when nothing is new', () => {
    const fixes = section.slice(section.indexOf('### Improved'))
    expect(releaseTitle(fixes)).toBe('Performance improvements')
  })

  it('falls back to the first title without headlines', () => {
    expect(releaseTitle('### Improved and fixed\n\n- **Keys stay put after undo**\n')).toBe(
      'Keys stay put after undo',
    )
  })

  it('puts the title under the version once, and keeps an edited one', () => {
    const titled = titleRelease(`# @dilemma/app\n\n${section}`, '2026.2.0')
    expect(titled).toContain(
      '## 2026.2.0\n\nIntroduces weight painting, wrapping and collisions\n\n### New',
    )
    expect(titleRelease(titled, '2026.2.0')).toBe(titled)
    const edited = titled.replace(
      'Introduces weight painting, wrapping and collisions',
      'Weight painting',
    )
    expect(titleOf(edited, '2026.2.0')).toBe('Weight painting')
  })

  it('leaves the title and headlines out of the notes', () => {
    const notes = notesOf(titleRelease(section, '2026.2.0'), '2026.2.0')
    expect(notes?.startsWith('### New')).toBe(true)
    expect(notes).not.toContain('headline')
  })
})

describe('checkSummary', () => {
  it('passes a plain entry', () => {
    expect(
      checkSummary(
        'pr: #91\n\nFingers wrap around objects\n\nPick the fingers and use Wrap Around Object.\n\nHeadline: wrapping and collisions',
      ),
    ).toEqual([])
  })

  it.each([
    ['Timeline improvements\n\nThe timeline is better.', 'too vague'],
    ['Timeline: keys snap to frames\n\nKeys land on whole frames.', 'area label'],
    ['Keys snap to frames.\n\nKeys land on whole frames.', 'punctuation'],
    ['Keys snap to frames', 'no sentences'],
    ['Keys snap to frames\n\nKeys land on whole frames — always.', 'dash'],
    ['Keys snap to frames\n\nA seamless way to keep keys on whole frames.', 'stock word'],
    [
      'Keys snap to frames\n\nKeys land on whole frames.\n\nHeadline: keys, frames and snapping',
      'Headline',
    ],
  ])('flags %j', (summary, problem) => {
    expect(checkSummary(summary).join('\n')).toContain(problem)
  })
})
