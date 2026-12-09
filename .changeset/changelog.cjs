// One line per change, in the changeset's own words, linked to its pull request.
// A changeset can name its pull request on a `pr: #12` line (or `pr: none`); otherwise the line
// links the pull request that added the changeset.
const { getCommitInfo } = require('@changesets/get-github-info')

const prLine = /^\s*pr:\s*(#?\d+|none)\s*$/im

async function getReleaseLine(changeset, _type, options) {
  const repo = options?.repo
  if (!repo)
    throw new Error('Set the repo option, such as ["./changelog.cjs", { "repo": "owner/name" }].')
  const named = prLine.exec(changeset.summary)?.[1]
  const text = changeset.summary.replace(prLine, '').trim().split('\n').join(' ')
  let pull = named === 'none' ? undefined : named?.replace('#', '')
  if (named === undefined && changeset.commit)
    pull = (await getCommitInfo({ repo, commit: changeset.commit }))?.pull?.number
  const link = pull ? ` ([#${pull}](https://github.com/${repo}/pull/${pull}))` : ''
  return `\n- ${text}${link}`
}

async function getDependencyReleaseLine() {
  return ''
}

module.exports = { getReleaseLine, getDependencyReleaseLine }
