import { addCharacter, type Clip } from '@dilemma/core'
import { createPrimitive, primitiveAssets } from '@dilemma/io'
import { editor } from './editor.ts'
import { useUi } from './ui-store.ts'

/** An isolated, editable motion study for the browser preview. */
export function openMotionExample() {
  const object = createPrimitive('cube', 'Cube')
  const clip: Clip = {
    id: crypto.randomUUID(),
    characterId: object.id,
    name: 'Bounce',
    start: 0,
    end: 90,
    fps: 30,
    layers: [
      {
        id: 'lift',
        name: 'Lift',
        muted: false,
        tracks: [
          {
            joint: 0,
            translations: {
              frames: [0, 24, 48, 66, 90],
              values: [0, 0.5, 0, 0, 1.1, 0, 0, 0.5, 0, 0, 0.85, 0, 0, 0.5, 0],
            },
          },
        ],
      },
    ],
    tracks: [
      {
        joint: 0,
        rotations: {
          frames: [0, 45, 90],
          values: [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 0, 1, 0, 0],
        },
        scales: {
          frames: [12, 24, 48, 60, 78],
          values: [1, 1, 1, 0.84, 1.25, 0.84, 1.16, 0.78, 1.16, 0.95, 1.1, 0.95, 1, 1, 1],
        },
      },
    ],
  }
  const ui = useUi.getState()
  ui.addAssets(object.id, primitiveAssets(object))
  editor.run(addCharacter(object, [clip]))
  editor.setPlayhead({ clipId: clip.id, frame: 42 })
  ui.setExpandedTimelineCharacter(object.id)
}
