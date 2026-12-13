# Changesets

A pull request that changes what people get in the app adds one changeset for itself: run `pnpm changeset`, pick `@dilemma/app`, and write the entry like this:

```md
---
'@dilemma/app': minor
---

pr: #91

Fingers wrap around objects and feet stay on the ground

Pick the fingers and use Wrap Around Object to close them around a ball or a box, or pick the feet and use Collide with Ground.

Headline: Wrapping and collisions
```

- `pr:` links the entry to its pull request in the changelog.
- **The title** names the change people will notice, in an animator's words: "Paint weights on any mesh", "Posing is twice as fast". Never the area alone ("Timeline", "Rig fixes") or an area label in front ("Timeline: …"). No pull request numbers, file names or formatting, no full stop, and 64 characters at most.
- **Then a blank line and one or two plain sentences** on what changed: what people see, where to find it and why it helps. Leave out how it was built.
- **`Headline:`** is the 1-3 word label that names the change in its release's title, such as `Weight painting`, `Introduces weight painting` or `performance improvements`. Give every new feature one, and a fix only when it is worth naming. Write it as it should read in the middle of the title; the first letter of the title is capitalized for you.

Write without filler: no dashes, no "not just X but Y", no stock words like seamless, robust or enhanced. `pnpm run check` checks every pending changeset.

- `minor` is something new, and the next release becomes a major one, such as 2026.0.2 to 2026.1.0.
- `patch` is an improvement or a fix, a routine release such as 2026.0.1 to 2026.0.2.
- `major` is not used. The year changes on its own on January 1 UTC.

Write one entry per pull request. Internal changes such as CI, docs and refactors need no changeset.

## Release titles

Each release has a title on the line under its version in `packages/app/CHANGELOG.md`, which also names its GitHub release. The version step builds it from the headlines: new features first, then fixes, up to three, joined with commas, such as "Wrapping and collisions, performance improvements". Edit that line in the **Release Dilemma** pull request when another change matters more, or when one big feature should carry the release alone, such as "Introduces weight painting".
