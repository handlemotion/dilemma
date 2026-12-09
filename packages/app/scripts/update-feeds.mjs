// Writes the update feeds a macOS release publishes: node scripts/update-feeds.mjs VERSION DIR
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { feedFor, feedName } from '../electron/update-feed.ts'

const [version, dir] = process.argv.slice(2)
if (!version || !dir) throw new Error('Usage: update-feeds.mjs VERSION DIR')
const publishedAt = new Date()
for (const arch of /** @type {const} */ (['arm64', 'x64'])) {
  const file = path.join(dir, feedName(arch))
  writeFileSync(file, `${JSON.stringify(feedFor(version, arch, publishedAt), null, 2)}\n`)
  console.log(`Wrote ${file}`)
}
