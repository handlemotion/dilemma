import { Bone, BufferGeometry, Group, MeshBasicMaterial, Skeleton, SkinnedMesh } from 'three'
import { expect, it } from 'vitest'
import { OnionSkins, type OnionSkin } from './onion-skin.ts'

/** A character of one bone and one skinned mesh. */
function body() {
  const bone = new Bone()
  const mesh = new SkinnedMesh(new BufferGeometry(), new MeshBasicMaterial())
  mesh.bind(new Skeleton([bone]))
  const root = new Group().add(bone, mesh)
  return { root, bones: [bone] }
}

const skin = (side: OnionSkin['side'], distance: number): OnionSkin => ({
  characterId: 'rig',
  world: new Float64Array(16),
  side,
  distance,
})

it('poses one ghost per skin, and fades them out from the playhead', () => {
  const ghosts = new OnionSkins()
  const rig = body()
  ghosts.set([skin('past', 1), skin('past', 2), skin('future', 1)], () => rig)
  const shown = ghosts.group.children.filter(({ visible }) => visible)
  expect(shown).toHaveLength(3)
  const opacity = (i: number) =>
    ((shown[i]!.children[1] as SkinnedMesh).material as MeshBasicMaterial).opacity
  expect(opacity(1)).toBeLessThan(opacity(0))
  ghosts.set([], () => rig)
  expect(ghosts.group.children.filter(({ visible }) => visible)).toHaveLength(0)
})

it('lets go of the ghosts of a character that left the viewport', () => {
  const ghosts = new OnionSkins()
  const rig = body()
  ghosts.set([skin('past', 1), skin('future', 1)], () => rig)
  expect(ghosts.group.children).toHaveLength(2)
  ghosts.set([], () => undefined)
  expect(ghosts.group.children).toHaveLength(0)
  // New meshes for the same character replace the old ghosts rather than adding to them.
  ghosts.set([skin('past', 1)], () => rig)
  ghosts.set([skin('past', 1)], () => body())
  expect(ghosts.group.children).toHaveLength(1)
})
