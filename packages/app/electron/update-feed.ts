/**
 * The update feed each release publishes and the app reads. It imports nothing, so the release
 * script runs it with plain Node.
 *
 * Each macOS release carries one feed per architecture, in Squirrel.Mac's JSON file format, next to
 * the zipped app it points to. The app follows every published release, pre-releases included,
 * since releases go out on one channel at a time.
 */

export const RELEASES = 'https://github.com/handlemotion/dilemma/releases'

export type UpdateArch = 'arm64' | 'x64'

export const feedName = (arch: UpdateArch) => `update-mac-${arch}.json`
export const archiveName = (version: string, arch: UpdateArch) =>
  `Dilemma-${version}-mac-${arch}.zip`
/** The newest releases, through GitHub's API. Drafts only show to signed-in maintainers. */
export const RELEASES_API = 'https://api.github.com/repos/handlemotion/dilemma/releases?per_page=20'
/** One release's feed, so the download stays on that release even if a newer one ships meanwhile. */
export const releaseFeedUrl = (version: string, arch: UpdateArch) =>
  `${RELEASES}/download/v${version}/${feedName(arch)}`
export const archiveUrl = (version: string, arch: UpdateArch) =>
  `${RELEASES}/download/v${version}/${archiveName(version, arch)}`
export const releasePage = (version: string) => `${RELEASES}/tag/v${version}`

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function parts(version: string): number[] {
  const match = VERSION.exec(version)
  if (!match) throw new Error(`${JSON.stringify(version)} is not a release version.`)
  return match.slice(1).map(Number)
}

/** Negative when `a` is older than `b`, positive when newer, zero when the same. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/**
 * The newest published version in a GitHub releases listing that carries a feed for `arch`, or
 * null. Drafts, test builds and tags that aren't release versions are left out.
 */
export function newestRelease(listing: unknown, arch: UpdateArch): string | null {
  if (!Array.isArray(listing)) throw new Error('GitHub sent no list of releases.')
  let newest: string | null = null
  for (const release of listing as { tag_name?: unknown; draft?: unknown; assets?: unknown }[]) {
    const tag = release?.tag_name
    if (release?.draft !== false || typeof tag !== 'string' || !VERSION.test(tag.slice(1))) continue
    if (!tag.startsWith('v')) continue
    const assets = Array.isArray(release.assets) ? (release.assets as { name?: unknown }[]) : []
    if (!assets.some((asset) => asset?.name === feedName(arch))) continue
    const version = tag.slice(1)
    if (!newest || compareVersions(version, newest) > 0) newest = version
  }
  return newest
}

export interface Feed {
  currentRelease: string
  releases: {
    version: string
    updateTo: { version: string; name: string; pub_date: string; url: string }
  }[]
}

export function feedFor(version: string, arch: UpdateArch, publishedAt: Date): Feed {
  parts(version)
  return {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          name: `Dilemma ${version}`,
          pub_date: publishedAt.toISOString(),
          url: archiveUrl(version, arch),
        },
      },
    ],
  }
}

export interface Update {
  version: string
  /** The feed to hand Squirrel.Mac, pinned to this release. */
  feedUrl: string
}

/** The release a feed offers. Throws for anything but a feed of ours that points at our own release. */
export function readFeed(json: unknown, arch: UpdateArch): Update {
  const feed = json as Partial<Feed> | null
  const version = feed?.currentRelease
  if (typeof version !== 'string') throw new Error('The update feed names no release.')
  parts(version)
  const release = Array.isArray(feed?.releases)
    ? feed.releases.find((entry) => entry?.version === version)
    : undefined
  if (release?.updateTo?.url !== archiveUrl(version, arch))
    throw new Error(`The update feed for ${version} doesn't point at that release's app.`)
  return { version, feedUrl: releaseFeedUrl(version, arch) }
}
