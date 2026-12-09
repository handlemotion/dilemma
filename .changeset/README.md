# Changesets

A pull request that changes what people get in the app adds one changeset for itself: run `pnpm changeset`, pick `@dilemma/app`, and write the entry like this:

```md
---
'@dilemma/app': minor
---

pr: #63

Hips, chest, head, hand and foot controls now key as curves you can edit in the graph editor.
```

- `minor` is something new, and the next release becomes a major one, such as 2026.0.2 to 2026.1.0.
- `patch` is an improvement or a fix, a routine release such as 2026.0.1 to 2026.0.2.
- `major` is not used. The year changes on its own on January 1 UTC.

Keep the entry to one or two lines in the simplest words an animator would use, and write one entry per pull request. The `pr:` line links the entry to its pull request in the changelog. Internal changes such as CI, docs and refactors need no changeset. See the README's Releasing section.
