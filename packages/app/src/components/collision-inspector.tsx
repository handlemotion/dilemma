import {
  collisionWeightAt,
  findCharacter,
  MAX_COLLISION_THICKNESS,
  sceneClip,
  type Character,
  type Collision,
} from '@dilemma/core'
import { editCollision, keyCollisionWeight, removeCollision } from '../collision-tools.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon } from '../icons/action.tsx'
import { NumberField } from './number-field.tsx'

/** The collisions on a character's take at the playhead, each with its settings. */
export function CollisionProperties({ character }: { character: Character }) {
  const state = useEditorState()
  const { doc, playhead } = state
  const active = doc.clips.find(({ id }) => id === playhead.clipId)
  const clip = active?.characterId === character.id ? active : sceneClip(state, character.id)
  if (!clip?.collisions?.length) return null
  return (
    <section aria-label="Collisions" className="space-y-2 border-t border-line px-2 py-2">
      <h3 className="text-[11px] font-medium text-muted">Collisions</h3>
      {clip.collisions.map((collision) => (
        <CollisionRow
          key={collision.id}
          clipId={clip.id}
          character={character}
          collision={collision}
          frame={playhead.frame}
        />
      ))}
    </section>
  )
}

function CollisionRow({
  clipId,
  character,
  collision,
  frame,
}: {
  clipId: string
  character: Character
  collision: Collision
  frame: number
}) {
  const { doc } = useEditorState()
  const { target, mode, parts } = collision
  const what =
    target.kind === 'ground' ? 'Ground' : (findCharacter(doc, target.id)?.name ?? 'Object')
  const names = parts.map(
    (part) => character.rig?.components.find(({ id }) => id === part)?.name ?? part,
  )
  const wrapping = mode === 'wrap'
  const edit = (changes: Partial<Collision>) =>
    editCollision(clipId, { ...collision, ...changes } as Collision)
  const label = `${what} collision`
  return (
    <div role="group" aria-label={label} className="space-y-1.5 rounded-md bg-control/40 p-1.5">
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium" title={what}>
            {what}
          </div>
          {names.length > 0 && (
            <div className="truncate text-[11px] text-muted" title={names.join(', ')}>
              {names.join(', ')}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="Wrap"
          aria-pressed={wrapping}
          title={
            wrapping
              ? 'Wrapping: chains curl in until they touch. Click to only push out'
              : 'Pushing out only. Click to also curl chains in until they touch'
          }
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-raised aria-pressed:bg-control aria-pressed:text-ink"
          onClick={() => edit({ mode: wrapping ? 'push' : 'wrap' })}
        >
          <ActionIcon name="wrapObject" size={14} />
        </button>
        <button
          type="button"
          aria-label="Remove Collision"
          title="Remove Collision"
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink"
          onClick={() => removeCollision(clipId, collision.id)}
        >
          <ActionIcon name="removeContact" size={14} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="text-[11px] text-muted">Thickness (m)</span>
          <NumberField
            label={`${label} thickness`}
            value={collision.thickness}
            min={0}
            max={MAX_COLLISION_THICKNESS}
            step={0.001}
            decimals={3}
            onCommit={(thickness) => edit({ thickness })}
          />
        </div>
        <div>
          <span className="text-[11px] text-muted">Weight</span>
          <NumberField
            label={`${label} weight`}
            value={collisionWeightAt(collision, frame)}
            min={0}
            max={1}
            step={0.05}
            decimals={2}
            onCommit={(weight) => keyCollisionWeight(clipId, collision.id, weight)}
          />
        </div>
      </div>
      {target.kind === 'ground' && (
        <div>
          <span className="text-[11px] text-muted">Ground height (m)</span>
          <NumberField
            label={`${label} ground height`}
            value={target.height}
            step={0.01}
            decimals={3}
            onCommit={(height) => edit({ target: { kind: 'ground', height } })}
          />
        </div>
      )}
    </div>
  )
}
