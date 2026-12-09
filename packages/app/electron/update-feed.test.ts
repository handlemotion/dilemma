import { describe, expect, it } from 'vitest'
import { compareVersions, feedFor, newestRelease, readFeed, releaseFeedUrl } from './update-feed.ts'

describe('compareVersions', () => {
  it('orders release versions by year, major and batch', () => {
    expect(compareVersions('2026.0.2', '2026.0.1')).toBeGreaterThan(0)
    expect(compareVersions('2026.0.10', '2026.0.9')).toBeGreaterThan(0)
    expect(compareVersions('2026.1.0', '2026.0.12')).toBeGreaterThan(0)
    expect(compareVersions('2027.0.1', '2026.4.0')).toBeGreaterThan(0)
    expect(compareVersions('2026.0.1', '2026.0.1')).toBe(0)
    expect(compareVersions('2026.0.1', '2026.0.2')).toBeLessThan(0)
  })

  it('refuses anything that is not a release version', () => {
    expect(() => compareVersions('2026.0.1-beta', '2026.0.1')).toThrow()
    expect(() => compareVersions('v2026.0.1', '2026.0.1')).toThrow()
  })
})

describe('newestRelease', () => {
  const feeds = [{ name: 'update-mac-arm64.json' }, { name: 'update-mac-x64.json' }]
  const release = (tag: string, extra: object = {}) => ({
    tag_name: tag,
    draft: false,
    prerelease: true,
    assets: feeds,
    ...extra,
  })

  it('picks the newest published version, pre-releases included', () => {
    const listing = [release('v2026.0.9'), release('v2026.1.0'), release('v2026.0.10')]
    expect(newestRelease(listing, 'arm64')).toBe('2026.1.0')
  })

  it('leaves out drafts, test builds and releases without a feed for this Mac', () => {
    const listing = [
      release('v2026.0.1', { assets: [] }),
      release('v2026.2.0', { draft: true }),
      release('test-41'),
      release('v2026.0.3', { assets: [{ name: 'update-mac-x64.json' }] }),
      release('v2026.0.2'),
    ]
    expect(newestRelease(listing, 'arm64')).toBe('2026.0.2')
    expect(newestRelease(listing, 'x64')).toBe('2026.0.3')
    expect(newestRelease([release('v2026.0.1', { assets: [] })], 'arm64')).toBeNull()
  })

  it('refuses anything but a list', () => {
    expect(() => newestRelease({ message: 'API rate limit exceeded' }, 'arm64')).toThrow()
  })
})

describe('readFeed', () => {
  it('reads back the feed a release writes, pinned to that release', () => {
    const feed = JSON.parse(JSON.stringify(feedFor('2026.0.2', 'arm64', new Date(0))))
    expect(readFeed(feed, 'arm64')).toEqual({
      version: '2026.0.2',
      feedUrl: releaseFeedUrl('2026.0.2', 'arm64'),
    })
  })

  it('refuses a feed for the other architecture', () => {
    expect(() => readFeed(feedFor('2026.0.2', 'x64', new Date(0)), 'arm64')).toThrow()
  })

  it('refuses a feed that points anywhere but our own release', () => {
    const feed = feedFor('2026.0.2', 'arm64', new Date(0))
    feed.releases[0]!.updateTo.url = 'https://example.com/Dilemma-2026.0.2-mac-arm64.zip'
    expect(() => readFeed(feed, 'arm64')).toThrow()
    expect(() => readFeed({ currentRelease: '2026.0.2', releases: [] }, 'arm64')).toThrow()
    expect(() => readFeed(null, 'arm64')).toThrow()
    expect(() => readFeed({ currentRelease: '../evil', releases: [] }, 'arm64')).toThrow()
  })
})
