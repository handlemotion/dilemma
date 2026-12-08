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

Run **Release macOS** from GitHub Actions on `main`. The workflow runs CI, builds Apple Silicon and Intel DMGs, and publishes both with generated release notes for the tagged commit.

Versions use `vYEAR.MAJOR.BATCH` and roll over on January 1 UTC. Choose `routine` to ship a batch of minor features and fixes. Choose `major` to bump the middle number and reset the last one to zero.

- The first routine release of the year is `v2026.0.1` and the next is `v2026.0.2`.
- A major release after `v2026.0.2` is `v2026.1.0`. A major release can also open the year at `v2026.1.0`.

To enable Developer ID signing and Apple notarization, set the GitHub Actions secrets `CSC_LINK` (base64 Developer ID Application `.p12`), `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`. With no signing secrets, CI signs the app ad hoc. macOS may require you to approve opening the downloaded app in Privacy & Security. [Apple’s instructions](https://support.apple.com/en-us/102445)

## License

Dilemma is AGPL-3.0-only. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
