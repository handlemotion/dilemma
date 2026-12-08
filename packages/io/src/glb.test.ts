import type { Clip } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import { exportGlb } from './glb.ts'
import { parseGltf } from './gltf.ts'
import { createPrimitive, primitiveAssets } from './primitive.ts'

/** A cube sliding along X, one key per end of the clip. */
function slide(fps: number, end: number) {
  const cube = createPrimitive('cube', 'Cube')
  const clip: Clip = {
    id: 'slide',
    name: 'Slide',
    characterId: cube.id,
    fps,
    start: 0,
    end,
    tracks: [],
  }
  const pose = new Float64Array([0, 0.5, 0, 0, 0, 0, 1, 1, 1, 1])
  return exportGlb(primitiveAssets(cube), clip, (frame) => {
    pose[0] = frame / end
    return pose
  })
}

describe('GLB export', () => {
  // glTF keeps seconds, not frames, so the rate rides along for the importer. Without it,
  // 23.976 reads back at 30 fps and 15 or 12 fps at twice their rate, with twice the frames.
  it.each([23.976, 29.97, 15, 12, 24])('reads back at the clip rate of %s fps', async (fps) => {
    const back = await parseGltf(await slide(fps, 40), 'slide.glb')
    const clip = back.clips[0]!
    expect([clip.fps, clip.start, clip.end]).toEqual([fps, 0, 40])
    const x = clip.tracks[0]!.translations!
    expect(x.frames).toEqual(Array.from({ length: 41 }, (_, frame) => frame))
    // Each value sits on its own frame. The float32 times make about 1e-7 of a frame's motion.
    for (let frame = 0; frame <= 40; frame++)
      expect(Math.abs(x.values![frame * 3]! - frame / 40)).toBeLessThan(1e-6)
  })
})
