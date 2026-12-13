import {
  bendControl,
  controlJoint,
  controlLabel,
  rigChains,
  rigEffectors,
  isEffector,
  LOOK_CONTROL,
  lookWeightAt,
  MAX_CONTACT_BLEND,
  CONTACT_TRANSITION_FRAMES,
  type Clip,
  type Contact,
  selectedControl,
  type Character,
  type ControlId,
} from '@dilemma/core'
import {
  editEffectorContact,
  keyLookWeight,
  selectJoints,
  selectedContact,
  toggleEffectorPin,
} from '../animation.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon } from '../icons/action.tsx'
import { Icon } from '../icons/central.tsx'
import { openRigSetup } from '../rig-setup.ts'
import { useUi } from '../ui-store.ts'
import { CollisionProperties } from './collision-inspector.tsx'
import { NumberField } from './number-field.tsx'
import { contactBounds } from './timeline-contacts.ts'

const groups = [
  { name: 'Body', controls: ['spine/hips', 'spine/chest', 'neck/head', 'neck/look'] },
  { name: 'Hands', controls: ['arm.L/ik', 'arm.R/ik'] },
  { name: 'Feet', controls: ['leg.L/ik', 'leg.R/ik'] },
] as const

export function PoseInspector({ character }: { character: Character }) {
  const { doc, playhead, selection } = useEditorState()
  const drafting = useUi((s) => s.transformDraft !== null)
  const contactSelection = useUi((s) => s.selectedContact)
  const { skeleton, rig } = character
  const clip = doc.clips.find(
    (item) => item.id === playhead.clipId && item.characterId === character.id,
  )
  const contact = selectedContact(clip, contactSelection)
  const ref = selection.joints.length === 1 ? selection.joints[0] : undefined
  const selected =
    ref?.characterId === character.id ? selectedControl(skeleton, rig, ref) : undefined
  const effector =
    selected && rigEffectors(rig).find((id) => id === selected || bendControl(id) === selected)
  const chains = rig?.confirmed ? rigChains(rig) : []
  const chain = selected && chains.find(({ id }) => selected.startsWith(`${id}/`))

  /** One control's row. A chain row selects the chain's first ring and stays lit for any of them. */
  function row(control: ControlId, name?: string, active = selected === control) {
    const joint = controlJoint(skeleton, rig, control)
    if (joint === undefined) return null
    const target = { characterId: character.id, joint, control }
    const label = name ?? controlLabel(rig, control)
    const pinned = isEffector(control) && Boolean(clip?.pins?.[control])
    return (
      <div
        key={control}
        className="selection-tint relative isolate flex min-h-7 min-w-0 items-center rounded-md hover:bg-control"
        data-tinted={active || undefined}
      >
        <button
          type="button"
          aria-pressed={active}
          className="min-w-0 flex-1 self-stretch truncate rounded-md px-2 text-left"
          onClick={() => selectJoints([target])}
        >
          {label}
        </button>
        {isEffector(control) && (
          <button
            type="button"
            aria-label={`Pin ${label.toLowerCase()}`}
            aria-pressed={pinned}
            title={
              pinned ? `Unpin ${label.toLowerCase()}` : `Pin ${label.toLowerCase()} for this clip`
            }
            disabled={drafting}
            className="me-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-raised aria-pressed:bg-control aria-pressed:text-ink disabled:opacity-50"
            onClick={() => {
              selectJoints([target])
              toggleEffectorPin()
            }}
          >
            <ActionIcon name="pinEffector" size={14} />
          </button>
        )}
      </div>
    )
  }

  if (
    !rig?.confirmed ||
    groups.every(({ controls }) =>
      controls.every((control) => controlJoint(skeleton, rig, control) === undefined),
    )
  ) {
    return (
      <section className="space-y-2 px-2 py-3" aria-label="Pose controls">
        <p className="text-xs text-muted">Match the rig’s joints to show pose handles.</p>
        <button
          type="button"
          className="shell-action gap-1.5"
          onClick={() => openRigSetup(character)}
        >
          <Icon name="confirmRig" />
          Set Up Rig
        </button>
      </section>
    )
  }

  return (
    <section aria-label="Pose controls" className="space-y-2 p-1">
      <h2 className="truncate px-2 pt-1.5 font-semibold" title={character.name}>
        {character.name}
      </h2>
      {groups.map(({ name, controls }) => {
        const rows = controls.map((control) => row(control)).filter(Boolean)
        if (!rows.length) return null
        return (
          <div key={name} role="group" aria-label={name}>
            <h3 className="px-2 pb-0.5 text-[11px] font-medium text-muted">{name}</h3>
            {rows}
          </div>
        )
      })}
      {chains.length > 0 && (
        <div role="group" aria-label="Chains">
          <h3 className="px-2 pb-0.5 text-[11px] font-medium text-muted">Chains</h3>
          {chains.map(({ id, name }) => row(`${id}/1`, name, chain?.id === id))}
        </div>
      )}
      {chain && (
        <div role="group" aria-label={`${chain.name} rings`}>
          <h3 className="truncate px-2 pb-0.5 text-[11px] font-medium text-muted">{chain.name}</h3>
          {(rig?.components.find(({ id }) => id === chain.id)?.joints ?? []).map((_, index) =>
            row(`${chain.id}/${index + 1}`),
          )}
        </div>
      )}
      {clip && contact && <ContactProperties key={contact.id} clip={clip} contact={contact} />}
      <CollisionProperties character={character} />
      {selected === LOOK_CONTROL && (
        <div role="group" aria-label="Look weight" className="px-2">
          <h3 className="pb-0.5 text-[11px] font-medium text-muted">Look weight</h3>
          <NumberField
            label="Look weight"
            value={lookWeightAt(clip, playhead.frame)}
            min={0}
            max={1}
            step={0.05}
            decimals={2}
            onCommit={(weight) => keyLookWeight(character.id, weight)}
          />
        </div>
      )}
      {effector && (
        <div role="group" aria-label="Bend direction">
          <h3 className="px-2 pb-0.5 text-[11px] font-medium text-muted">Bend direction</h3>
          {row(bendControl(effector))}
        </div>
      )}
    </section>
  )
}

function ContactProperties({ clip, contact }: { clip: Clip; contact: Contact }) {
  const { prop } = contact
  const bounds = contactBounds(clip, contact)
  const edit = (changes: Partial<Contact>) =>
    editEffectorContact(clip.id, contact.id, { ...contact, ...changes })

  return (
    <section aria-label="Contact properties" className="space-y-2 border-t border-line px-2 py-2">
      <div className="flex items-center justify-between gap-1">
        <h3 className="text-[11px] font-medium">
          {controlLabel(undefined, contact.effector)} {prop ? 'grip' : 'plant'}
        </h3>
        <button
          type="button"
          className="shell-icon rounded-sm text-muted hover:text-ink"
          aria-label="Remove Contact"
          title="Remove Contact"
          onClick={() => editEffectorContact(clip.id, contact.id)}
        >
          <ActionIcon name="removeContact" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="text-[11px] text-muted">Start</span>
          <NumberField
            label="Contact start frame"
            value={contact.start}
            min={bounds.start}
            max={contact.end}
            onCommit={(start) => edit({ start })}
          />
        </div>
        <div>
          <span className="text-[11px] text-muted">End</span>
          <NumberField
            label="Contact end frame"
            value={contact.end}
            min={contact.start}
            max={bounds.end}
            onCommit={(end) => edit({ end })}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="text-[11px] text-muted">Blend in</span>
          <NumberField
            label="Blend in"
            value={contact.blendIn ?? CONTACT_TRANSITION_FRAMES}
            min={0}
            max={MAX_CONTACT_BLEND}
            onCommit={(blendIn) => edit({ blendIn })}
          />
        </div>
        <div>
          <span className="text-[11px] text-muted">Blend out</span>
          <NumberField
            label="Blend out"
            value={contact.blendOut ?? CONTACT_TRANSITION_FRAMES}
            min={0}
            max={MAX_CONTACT_BLEND}
            onCommit={(blendOut) => edit({ blendOut })}
          />
        </div>
      </div>
      {prop && (
        <div>
          <span className="text-[11px] text-muted">Prop position (m)</span>
          <div className="grid grid-cols-3 gap-1">
            {(['X', 'Y', 'Z'] as const).map((axis, index) => (
              <NumberField
                key={axis}
                label={`Prop ${axis}`}
                prefix={axis}
                step={0.01}
                decimals={4}
                value={prop.position[index]!}
                onCommit={(value) => {
                  const position = [...prop.position] as typeof prop.position
                  position[index] = value
                  edit({ prop: { ...prop, position } })
                }}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
