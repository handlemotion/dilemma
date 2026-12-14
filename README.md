# Dilemma

Dilemma is an open-source desktop app for professional character rigging and animation. It covers both steps of the pipeline: building and fitting the rig a character is posed with, then taking shots from blocking through polish and delivery.

The goal is to make that work faster, especially when a rig or a shot comes back with notes. Riggers and animators work on the same character in one place, revise rigs, timing, poses and contacts directly, keep control over the result, and hand off work that the next artist can keep editing in Maya, Blender, or the studio's existing pipeline.

Today Dilemma imports skinned characters from glTF and FBX, fits rigs built from components and custom FK chains, and supports FK and full-body IK posing, key and curve editing, and timed contacts. It saves editable projects and exports baked clips as GLB or FBX. FBX export uses a local Blender installation. The app is currently available for macOS.

## Running it

Get the latest DMG from [GitHub Releases](https://github.com/handlemotion/dilemma/releases), or use Node 24 and pnpm 11 to run from source.

```sh
pnpm install
pnpm dev
```

The workspace uses its built-in toolbar icons by default. To use Central’s outlined React icons, set `CENTRAL_LICENSE_KEY` before running `pnpm install`, then restart the app. Release builds use the licensed icons.

Run `pnpm run check` for the same checks as CI. Run `pnpm fetch-assets` to download sample glTF and FBX characters for import tests.

FBX files are read by [ufbx](https://github.com/ufbx/ufbx), compiled to WebAssembly from `packages/io/fbx`. The compiled module is checked in, so building the app needs nothing extra. After changing the C sources, rebuild it with [wasi-sdk](https://github.com/WebAssembly/wasi-sdk): `WASI_SDK_PATH=/path/to/wasi-sdk pnpm --filter @dilemma/io build:fbx`.

## Releasing

Releases are signed with a Developer ID certificate and notarized by Apple, so they open without a Gatekeeper prompt. Until Dilemma has a stable release, each one is published as an alpha pre-release; `CHANNEL` in `.github/workflows/release.yml` switches that.

1. **A pull request that changes what people get in the app adds a changeset.** Run `pnpm changeset`, pick `@dilemma/app` and write a short title, one or two sentences and, for something new, a `Headline:` of 1-3 words, as `.changeset/README.md` shows. Choose `patch` for a routine release or `minor` for a major one. Internal changes such as CI, docs and refactors need none.
2. **Merge pull requests as usual.** On every push to `main`, the **Release macOS** workflow keeps one pull request open, **Release Dilemma**, that applies the pending changesets: the new version in `packages/app/package.json` and its notes in `packages/app/CHANGELOG.md`, under a title built from the headlines, such as "Wrapping and collisions, performance improvements". Edit the title in that pull request to name the release yourself.
3. **Merge the release pull request to ship.** `main` then has a version with no GitHub release, so the workflow runs CI, builds the Apple silicon and Intel disk images, signs and notarizes them, checks them the way Gatekeeper does, and publishes `v<version>` named after its title, with the changelog section as its notes. A failed run leaves at most a draft, which the next run replaces.

Run **Release macOS** by hand to retry the current version, or with `unsigned` for an ad hoc signed test build in a draft pre-release.

Versions use `vYEAR.MAJOR.BATCH` and roll over on January 1 UTC.

- The first routine release of the year is `v2026.0.1` and the next is `v2026.0.2`.
- A major release after `v2026.0.2` is `v2026.1.0`. A major release can also open the year at `v2026.1.0`.

The release secrets live in Doppler (project `dilemma`, config `ci`), which syncs them to the repository's Actions secrets: `APPLE_CERTIFICATE` (base64 Developer ID Application `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password), `APPLE_TEAM_ID` and `CENTRAL_LICENSE_KEY` (the Central Icons license, which release builds need). Change them in Doppler, not in GitHub.

Each release also publishes the zipped apps and an update feed per architecture (`update-mac-arm64.json`, `update-mac-x64.json`). The installed app follows every published release, alpha ones included. It checks for a newer one 30 seconds after launch, every four hours after that, and when you choose **Dilemma > Check for Updates…**. A copy in the Applications folder downloads the update in the background with macOS's Squirrel updater, which only accepts an app signed by the same team, and installs it when you quit. **Restart to Update…** in the same menu asks to save as quitting does, installs the update, and opens Dilemma again with the project that was open. A copy that is signed ad hoc, such as a test build, or that runs from outside Applications, can't replace itself, so it points to the release page instead.

## License

Dilemma is AGPL-3.0-only. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

## Rust solve (WebAssembly)

The pose solve is being ported to Rust in `packages/solve/rust`, compiled to `packages/solve/wasm/solve.wasm`. The TypeScript solve stays the default. Install the target once with `rustup target add wasm32-unknown-unknown`, then `pnpm run build:wasm` builds it (`pnpm run check` does too). `pnpm run goldens` rewrites the reference outputs in `packages/solve/goldens`, and `pnpm run bench:solve` compares TypeScript with wasm.
