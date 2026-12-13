// The changelog entry Changesets writes for each changeset (config.json's "changelog"):
//
//   - **Fingers wrap around objects** <!-- headline: wrapping and collisions -->
//
//     Pick the fingers and use Wrap Around Object. ([#91](https://github.com/handlemotion/dilemma/pull/91))
//
// The summary's format and the release title built from the headlines are in scripts/changelog.ts. A changeset
// names its pull request on a `pr: #12` line (or `pr: none`); otherwise the entry links the pull request that
// added the changeset.
import { getCommitInfo } from '@changesets/get-github-info'
import { changelogEntry, splitSummary } from '../scripts/changelog.ts'

async function getReleaseLine(changeset, _type, options) {
  const repo = options?.repo
  if (!repo)
    throw new Error('Set the repo option, such as ["./changelog.mjs", { "repo": "owner/name" }].')
  const summary = splitSummary(changeset.summary)
  let pull = summary.pr === 'none' ? undefined : summary.pr
  if (summary.pr === undefined && changeset.commit)
    pull = (await getCommitInfo({ repo, commit: changeset.commit }))?.pull?.number
  const link = pull ? `([#${pull}](https://github.com/${repo}/pull/${pull}))` : ''
  return changelogEntry(summary, link)
}

async function getDependencyReleaseLine() {
  return ''
}

export default { getReleaseLine, getDependencyReleaseLine }
