// The app's release notes: how a changeset is written, how it lands in packages/app/CHANGELOG.md, and how a
// release gets its title. Read by .changeset/changelog.mjs, scripts/release-version.mjs, scripts/release-notes.mjs
// and the changeset check in scripts/changelog.test.ts. Plain, erasable TypeScript, so Node runs it as it is.

/**
 * A changeset's summary: an optional `pr: #12` line, a short title, a blank line, one or two sentences, and for
 * a new feature a last line `Headline: <1-3 words>` that names it in its release's title.
 */
export type Summary = { title: string; body: string; pr?: string; headline?: string }

const PR_LINE = /^\s*pr:\s*(#?\d+|none)\s*$/i
const HEADLINE_LINE = /^\s*headline:\s*(.*)$/i

export function splitSummary(summary: string): Summary {
  const lines = summary.trim().split('\n')
  const pr = lines.map((line) => PR_LINE.exec(line)?.[1]).find(Boolean)
  const headline = lines.map((line) => HEADLINE_LINE.exec(line)?.[1]?.trim()).find(Boolean)
  const rest = lines.filter((line) => !PR_LINE.test(line) && !HEADLINE_LINE.test(line))
  while (rest.length > 0 && !rest[0]?.trim()) rest.shift()
  const [title = '', ...body] = rest
  return {
    title: title.trim(),
    body: body.join('\n').trim(),
    ...(pr ? { pr: pr.replace('#', '') } : {}),
    ...(headline ? { headline } : {}),
  }
}

/** The headline rides on the entry's first line, hidden from readers: `- **Title** <!-- headline: Weight painting -->`. */
const HEADLINE_COMMENT = /\s*<!-- headline: (.+?) -->/

/** One changelog entry: the bold title, then its sentences indented under it, ending with the pull request link. */
export function changelogEntry(summary: Summary, link: string): string {
  const label = summary.headline ? ` <!-- headline: ${summary.headline} -->` : ''
  const text = [summary.body, link].filter(Boolean).join(' ')
  const indented = text
    .split('\n')
    .map((line) => (line ? `  ${line}` : ''))
    .join('\n')
  return text
    ? `\n\n- **${summary.title}**${label}\n\n${indented}\n`
    : `\n\n- **${summary.title}**${label}\n`
}

/** A release title is about this long at most, after `Dilemma v2026.1.2: `. */
export const RELEASE_TITLE_MAX = 60

type Section = {
  lead: string[]
  groups: { heading: string; headlines: string[]; titles: string[] }[]
}

function readSection(body: string): Section {
  const section: Section = { lead: [], groups: [] }
  for (const line of body.split('\n')) {
    const group = section.groups.at(-1)
    if (line.startsWith('### '))
      section.groups.push({ heading: line.slice(4).trim(), headlines: [], titles: [] })
    else if (line.startsWith('- ') && group) {
      const headline = HEADLINE_COMMENT.exec(line)?.[1]?.trim()
      if (headline) group.headlines.push(headline)
      group.titles.push(
        /^- \*\*(.+?)\*\*/.exec(line)?.[1] ?? line.slice(2).replace(HEADLINE_COMMENT, ''),
      )
    } else if (!group && line.trim()) section.lead.push(line.trim())
  }
  return section
}

/**
 * The title of a release from its changes' headlines: new features first, then fixes, up to three, joined with
 * commas, such as "Weight painting, wrapping and collisions, faster posing". Headlines that would run past `max`
 * characters are dropped from the end. With no headlines it is the first change's title.
 */
export function releaseTitle(body: string, max = RELEASE_TITLE_MAX): string | undefined {
  const { groups } = readSection(body)
  const ordered = groups.toSorted(
    (a, b) => Number(b.heading === 'New') - Number(a.heading === 'New'),
  )
  const picked = [...new Set(ordered.flatMap((g) => g.headlines))].slice(0, 3)
  while (picked.length > 1 && picked.join(', ').length > max) picked.pop()
  if (picked.length > 0) {
    const title = picked.join(', ')
    return title.charAt(0).toUpperCase() + title.slice(1)
  }
  return ordered.flatMap((g) => g.titles)[0]
}

/** The lines of `## <version>` in `markdown`, without the heading; undefined when there is no such section. */
function sectionOf(markdown: string, version: string): string | undefined {
  const lines = markdown.split('\n')
  const start = lines.indexOf(`## ${version}`)
  if (start < 0) return undefined
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n')
}

/**
 * Puts the release title on the line under `## <version>`, unless that section already has one. The title is
 * plain text before the section's first group, so it can be edited in the release pull request.
 */
export function titleRelease(markdown: string, version: string): string {
  const body = sectionOf(markdown, version)
  if (body === undefined) throw new Error(`The changelog has no section for ${version}.`)
  if (readSection(body).lead.length > 0) return markdown
  const title = releaseTitle(body)
  if (!title) return markdown
  return markdown.replace(`## ${version}\n`, `## ${version}\n\n${title}\n`)
}

/** The curated title of `## <version>`: the line under its heading, else one built from its headlines. */
export function titleOf(markdown: string, version: string): string | undefined {
  const body = sectionOf(markdown, version)
  if (body === undefined) return undefined
  const { lead } = readSection(body)
  return lead.length > 0 ? lead.join(' ') : releaseTitle(body)
}

/** The notes of `## <version>` for its GitHub release: its groups and entries, without the title or headline comments. */
export function notesOf(markdown: string, version: string): string | undefined {
  const body = sectionOf(markdown, version)
  if (body === undefined) return undefined
  const lines = body.split('\n')
  const first = lines.findIndex((line) => line.startsWith('#') || line.startsWith('- '))
  return (first < 0 ? lines : lines.slice(first))
    .join('\n')
    .replace(new RegExp(HEADLINE_COMMENT, 'g'), '')
    .trim()
}

/** Titles show whole in a release's notes and in a narrow list. */
export const TITLE_MAX = 64

// Words that name an area or a kind of change, not the change itself: a title made only of these
// ("Timeline", "Bug fixes", "Viewport improvements") says where something changed but never what.
const VAGUE = new Set(
  'a an the and of to in on for with some more various misc minor small big new app ui ux timeline viewport toolbar inspector outliner graph editor menu menus panel rig rigs fix fixes fixed bug bugs improvement improvements improve improved update updates updated change changes changed tweak tweaks polish refactor cleanup release stuff things'.split(
    ' ',
  ),
)

// Words that rarely say anything a plain one would not.
const STOCK =
  /\b(seamless(ly)?|robust|leverag\w*|delv\w*|streamlin\w*|elevat\w*|empower\w*|supercharg\w*|game.?changer|cutting.?edge|effortless(ly)?|unlock\w*|intuitive(ly)?|enhanc\w*|utiliz\w*|comprehensive|functionality)\b/i

/** What breaks the house rule for a changeset summary; empty when it is fine. */
export function checkSummary(summary: string): string[] {
  const { title, body, headline } = splitSummary(summary)
  if (!title)
    return ['no title: start with a short title, then a blank line, then one or two sentences']
  const problems: string[] = []
  const words = title.split(/\s+/).filter(Boolean)
  if (
    words.length < 2 ||
    words.every((word) => VAGUE.has(word.toLowerCase().replace(/[^a-z]/g, '')))
  )
    problems.push(
      `title "${title}" is too vague: name what people will notice ("Fingers wrap around objects", not "Rig fixes")`,
    )
  if (/^[\w' ]{1,24}:\s/.test(title))
    problems.push(
      `title "${title}" starts with an area label: drop "${title.split(':')[0]}:" and say what changed`,
    )
  if (title.length > TITLE_MAX)
    problems.push(`title is ${title.length} characters: keep it to ${TITLE_MAX}`)
  if (/#\d+|\bPR ?\d+|\bpull\/\d+/i.test(title))
    problems.push(`title "${title}" has a pull request number: the changelog links it`)
  if (/`|\*\*|\b[\w-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|css|ya?ml)\b/.test(title))
    problems.push(
      `title "${title}" has code, a file name or formatting: say what people see instead`,
    )
  if (/[.:;]$/.test(title)) problems.push(`title "${title}" ends in punctuation: a title has none`)
  if (!body)
    problems.push(
      'no sentences under the title: add a blank line, then one or two sentences on what changed',
    )
  if (/[—–]/.test(summary))
    problems.push('has a dash (— or –): use a comma, a colon or a full stop')
  const stock = STOCK.exec(summary)
  if (stock) problems.push(`"${stock[0]}" is a stock word: say what it does plainly`)
  if (/^\s*headline:/im.test(summary) && !headline)
    problems.push('empty Headline: give 1-3 words, or drop the line')
  if (
    headline &&
    (headline.split(/\s+/).length > 3 || headline.length > 28 || /[.:;,&#`/]/.test(headline))
  )
    problems.push(
      `Headline "${headline}" should be 1-3 plain words with no punctuation, like "Weight painting"`,
    )
  return problems
}
