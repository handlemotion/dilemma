# Dilemma, rules for agents

Dilemma is an AGPL-3.0-only desktop app for professional character rigging and animation. Both steps of the pipeline happen in it: building and fitting rigs, and animating shots from blocking through polish and handoff to the studio's existing pipeline.

## Layout

There are five packages under `packages/`, and a package only imports the ones below it.

| Package | What it does                                                                    | What it may import        |
| ------- | ------------------------------------------------------------------------------- | ------------------------- |
| `core`  | document model, commands, undo, selection, playhead                             | nothing                   |
| `solve` | the pose solve, deterministic, on typed arrays                                  | `core`                    |
| `io`    | glTF and FBX import, export                                                     | `core`, three.js          |
| `view`  | the three.js viewport, which draws the solved pose and reports clicks and drags | `core`, `solve`, three.js |
| `app`   | the Electron shell and the React UI                                             | all of the above          |

`pnpm run check` runs the typecheck, oxlint with the layer rule, oxfmt and vitest, the same as CI. `pnpm dev` starts the app, and `pnpm fetch-assets` downloads the glTF and FBX test characters. FBX import runs ufbx compiled to WebAssembly from `packages/io/fbx`, and the README says how to rebuild it.

## Rules

1. `core` and `solve` import nothing from React, three.js, Electron, Node or the DOM. oxlint fails the build if they do, and their tsconfigs leave out the DOM types.
2. Every change to the document is a `Command` with an inverse, run through `Editor.run`. No code changes the document directly.
3. `view` keeps no state of its own. It draws the solved pose and reports what the user clicked or dragged.
4. `solve` is deterministic. The same document at the same frame gives the same pose, so it never reads a clock or a random number.
5. `solve` works on typed arrays, not object graphs.
6. The document is plain JSON with a `version`. Only bump `DOCUMENT_VERSION` together with a migration in `core/src/migrate.ts` and a test that loads the old version.
7. Units and axes follow glTF: meters, Y up, right-handed, quaternions as `[x, y, z, w]`.
8. Key times are integer frames against the clip's fps, never float seconds.
9. A full pose solve for a 70-joint humanoid takes under 2 ms. A test measures it.
10. UI state lives in zustand. Document state never does.
11. Tint selected rows, timeline keys, and menu items by multiplying a translucent brand-blue layer over the item and its contents. Keep text, icons, and controls visible under the tint.
12. Large toolbar icon buttons use white fills without borders. Compact icon buttons sit flat at rest. Selected icon buttons use a light blue fill. Color workflow glyphs by action group and keep transport glyphs neutral. Use the filled field style for property inputs.
13. Buttons must be icon-only. Visible button text is prohibited. Give each button an accessible name and a tooltip. Group buttons only when their actions are related. The one exception is a navigation crumb, such as the scene crumb above the timeline, which shows the name of the place it goes to.
14. Colors that mark meaning, such as axes, layers and track kinds, are rich and saturated, as bright as the timeline's layer colors (`#4089e5`, `#ce584a`, `#29937d`). Don't use washed-out, translucent or grayed versions; a darker shade of the same hue marks a secondary state.
15. A toggle for a mode that stays on, such as loop playback or orthographic view, shows its state by changing its icon, with no highlight fill.
16. Icons come only from Central, `@central-icons-react/round-outlined-radius-3-stroke-1.5` (filled glyphs from the matching filled set). Never draw, trace, edit or approximate an icon, not even "in the Central style". A new action gets a Central icon chosen by name in `packages/app/central-icons/actions.jsx`; the built-in set in `packages/app/src/icons/builtin-actions.tsx` holds only Central glyphs, and an action it has no copy for points at the nearest one in `nearest`. A test fails an action without a Central icon.

## Writing docs and comments

- Describe Dilemma as a rigging and animation app. Don't narrow it to one role or one step of the pipeline.
- Docs and comments describe the product and the code as they are now. Leave out how they got that way: no conversations, no who asked for what, no "we decided this on" a date, no chat, PR or ticket history. Git history already records that.
- Don't freeze scope. Dilemma is early and still changing, so don't write that a feature will never exist, is out of scope or is locked. State the current behavior and let it change.

## Release notes

- A pull request that changes what people get in the app adds one changeset for that pull request: run `pnpm changeset`, pick `@dilemma/app`, and put `pr: #<number>` on the first line of the summary. Use `minor` for something new and `patch` for an improvement or a fix.
- Write the summary as `.changeset/README.md` shows: a short title that names what people will notice ("Fingers wrap around objects and feet stay on the ground", not "Rig fixes"), a blank line, one or two plain sentences, and for something new a last line `Headline: <1-3 words>` ("Wrapping and collisions", "Introduces weight painting"). The headlines build the release's title.
- Write it with the humanizer skill and the other writing skills, in the simplest words an animator would use. No dashes, stock words or file names. `pnpm run check` fails a changeset that breaks these rules.
- One entry per pull request. Don't group several pull requests into one entry.

## License and reuse

- A file taken from another AGPL project keeps its copyright line, and the same pull request adds it to `NOTICE.md`.
- Reused code follows the layer rules too, so nothing that imports React, three.js or Electron goes into `core` or `solve`.
- Don't use another project's name or mark in the product.
- Keep required third-party license notices with distributed assets and dependencies.
- Blender runs as a separate command-line process. Don't copy its code in.
- The Maya bridge lives in its own folder and links nothing from Autodesk's SDK into the app.

## Secrets

- Secrets live in Doppler, project `dilemma`, config `ci`, which syncs them to the repository's Actions secrets. Add or change a secret in Doppler, never in GitHub, and read what exists with `doppler secrets --project dilemma --config ci --only-names`.- The release workflow signs and notarizes with `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` from Doppler, and installs the licensed icons with `CENTRAL_LICENSE_KEY`.
