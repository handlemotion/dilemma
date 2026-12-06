import { addCharacter, type AxisCurves, type Clip } from '@dilemma/core'
import { createPrimitive, primitiveAssets } from '@dilemma/io'
import { editor } from './editor.ts'
import { useUi } from './ui-store.ts'

function yKeys(points: [number, number][]): AxisCurves {
  return [[], points.map(([frame, value]) => ({ frame, value, interpolation: 'linear' })), []]
}

/** An isolated, editable motion study for the browser preview. */
export function openMotionExample() {
  const object = createPrimitive('cube', 'Cube')
  const clip: Clip = {
    id: crypto.randomUUID(),
    characterId: object.id,
    name: 'Motion study',
    start: 0,
    end: 90,
    fps: 30,
    tracks: [],
    layers: [
      {
        id: 'turn',
        name: 'Turn',
        muted: false,
        tracks: [
          {
            joint: 0,
            rotations: {
              curves: yKeys([
                [0, 0],
                [45, 90],
                [90, 180],
              ]),
            },
          },
        ],
      },
      {
        id: 'bounce',
        name: 'Bounce',
        muted: false,
        tracks: [
          {
            joint: 0,
            translations: {
              curves: yKeys([
                [0, 0.5],
                [24, 1.1],
                [48, 0.5],
                [66, 0.85],
                [90, 0.5],
              ]),
            },
            scales: {
              curves: yKeys([
                [12, 1],
                [24, 1.25],
                [48, 0.78],
                [60, 1.1],
                [78, 1],
              ]),
            },
          },
        ],
      },
    ],
  }
  const ui = useUi.getState()
  ui.addAssets(object.id, primitiveAssets(object))
  editor.run(addCharacter(object, [clip]))
  editor.setPlayhead({ clipId: clip.id, frame: 42 })
  ui.setTimelineObjectExpanded(object.id, true)
}
