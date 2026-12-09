# Changesets

A pull request that changes what people get in the app adds a changeset: run `pnpm changeset`, pick `@dilemma/app`, and write one or two sentences for the release notes in the animator's words.

- `patch` adds the change to the next routine release, such as 2026.0.1 to 2026.0.2.
- `minor` makes the next release a major one, such as 2026.0.2 to 2026.1.0.
- `major` is not used. The year changes on its own on January 1 UTC.

Internal changes such as CI, docs and refactors need no changeset. See the README's Releasing section.
