import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Recovery } from './recovery.ts'

let dir: string
let time: number
const now = () => time
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dilemma-recovery-'))
  time = 1000
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const doc = { version: 1, characters: [] }

describe('Recovery', () => {
  it('has nothing to offer on a first launch', async () => {
    expect(await new Recovery(dir, now).pending()).toBeNull()
  })

  it('offers back the work it kept, with the project it belongs to', async () => {
    await new Recovery(dir, now).keep(doc, '/work/shot.dilemma')
    time = 5000
    expect(await new Recovery(dir, now).pending()).toEqual({
      savedAt: 1000,
      projectPath: '/work/shot.dilemma',
      doc,
    })
  })

  it('keeps only the latest work, in a file readable by the user alone', async () => {
    const recovery = new Recovery(dir, now)
    await recovery.keep({ ...doc, n: 1 }, null)
    time = 2000
    await recovery.keep({ ...doc, n: 2 }, null)
    expect((await recovery.pending())?.doc).toEqual({ ...doc, n: 2 })
    expect(fs.statSync(recovery.file).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(dir)).toEqual(['recovery.json'])
  })

  it('offers nothing after a clean save or exit', async () => {
    const recovery = new Recovery(dir, now)
    await recovery.keep(doc, null)
    time = 2000
    await recovery.clear()
    expect(fs.existsSync(recovery.file)).toBe(false)
    expect(await new Recovery(dir, now).pending()).toBeNull()
  })

  it('drops work kept before the last clean exit instead of offering it', async () => {
    const recovery = new Recovery(dir, now)
    time = 3000
    await recovery.clear()
    // a recovery file older than the clean mark, as a crash between the two writes leaves
    fs.writeFileSync(recovery.file, JSON.stringify({ savedAt: 2000, projectPath: null, doc }))
    expect(await new Recovery(dir, now).pending()).toBeNull()
    expect(fs.existsSync(recovery.file)).toBe(false)
  })

  it('offers work kept after a clean save, even in the same millisecond', async () => {
    const recovery = new Recovery(dir, now)
    await recovery.clear()
    await recovery.keep(doc, null)
    expect((await new Recovery(dir, now).pending())?.doc).toEqual(doc)
  })

  it('runs keeps and clears in the order they were asked for', async () => {
    const recovery = new Recovery(dir, now)
    void recovery.keep(doc, null)
    await recovery.clear()
    expect(await recovery.pending()).toBeNull()
  })

  it('sets aside a recovery file it cannot read, and offers nothing', async () => {
    const recovery = new Recovery(dir, now)
    fs.writeFileSync(recovery.file, '{ cut short')
    time = 7000
    expect(await recovery.pending()).toBeNull()
    expect(fs.readFileSync(`${recovery.file}.corrupt-7000`, 'utf8')).toBe('{ cut short')
    expect(fs.existsSync(recovery.file)).toBe(false)
  })

  it('moves work it could not restore where later keeps and clears leave it', async () => {
    const recovery = new Recovery(dir, now)
    await recovery.keep(doc, null)
    time = 9000
    const aside = await recovery.setAside()
    expect(aside).toBe(path.join(dir, 'recovery-9000.json'))
    await recovery.keep({ ...doc, n: 2 }, null)
    await recovery.clear()
    expect(JSON.parse(fs.readFileSync(aside!, 'utf8')).doc).toEqual(doc)
    expect(await recovery.setAside()).toBeNull()
  })

  it('creates the folder it keeps work in', async () => {
    const recovery = new Recovery(path.join(dir, 'userData'), now)
    await recovery.keep(doc, null)
    expect(await recovery.pending()).not.toBeNull()
  })
})
