import type { Character, Collision } from '@dilemma/core'
import {
  compileCollisions,
  compileSkeleton,
  createPose,
  solvePose,
  type Collider,
  type ColliderPose,
} from '@dilemma/solve'
import { scene } from '@dilemma/solve/fixture'

/**
 * The combined fixture with collisions: every rig part against a raised ground, then against a
 * sphere near the reaching hand, with a weight that fades in, and its sword riding on the hand
 * and held off the ground as a rigid object.
 */
export function collisionScene(count: number) {
  const s = scene(count)
  const { skeleton, character } = s
  const parts = character.rig.components.map(({ id }) => id)
  const base = { parts, mode: 'wrap', thickness: 0.01 } as const
  const collisions: Collision[] = [
    { ...base, id: 'ground', target: { kind: 'ground', height: 0.12 } },
    {
      ...base,
      id: 'ball',
      target: { kind: 'object', id: 'ball' },
      weight: [
        { frame: 0, value: 0.3, interpolation: 'linear' },
        { frame: 20, value: 1, interpolation: 'constant' },
      ],
    },
    { ...base, id: 'push', mode: 'push', target: { kind: 'object', id: 'ball' } },
  ]
  const compiled = compileCollisions({ collisions }, character as unknown as Character, skeleton)
  // A sphere of diameter 0.5 in front of the right hand's reach.
  const ball = compileSkeleton({
    joints: [
      {
        id: 'ball',
        name: 'ball',
        parent: -1,
        rest: { translation: [-0.5, 1.25, 0.2], rotation: [0, 0, 0, 1], scale: [0.5, 0.5, 0.5] },
      },
    ],
  })
  const ballPose = createPose(ball)
  solvePose(ball, null, 0, ballPose)
  const collider: Collider = { shape: 'sphere', pose: ballPose }
  const objects: ColliderPose = (id) => (id === 'ball' ? collider : null)
  // The sword, held off a ground that is higher than where it rides.
  const swordCollisions = compileCollisions(
    {
      collisions: [
        {
          id: 'floor',
          parts: [],
          mode: 'push',
          thickness: 0.02,
          target: { kind: 'ground', height: 1.2 },
        },
      ],
    },
    { source: { uri: 'primitive:box' }, skeleton: { joints: [] } } as unknown as Character,
    s.prop,
  )
  return { ...s, collisions: compiled, objects, swordCollisions }
}
