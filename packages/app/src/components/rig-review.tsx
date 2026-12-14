import {
  canMapJoint,
  chainJoints,
  controlLabel,
  RIG_ROLES,
  MAX_LIMB_JOINTS,
  MIN_LIMB_JOINTS,
  validChains,
  validRigPicks,
  type Character,
  type RigChain,
  type RigRole,
} from '@dilemma/core'
import { Fragment, useEffect, useId, useRef, type Ref } from 'react'
import { useEditorState } from '../editor.ts'
import { Icon } from '../icons/central.tsx'
import { ActionIcon } from '../icons/action.tsx'
import {
  assignRigJoint,
  chainsStep,
  closeRigSetup,
  confirmRigSetupStep,
  finishRigSetup,
  openRigSetup,
  removeRigChain,
  reviewStep,
  setRigChainEnd,
  rigSetupSteps,
  skipRigSetup,
  toggleChainPick,
  updateRigSetup,
} from '../rig-setup.ts'
import { useUi, type RigSetupDraft } from '../ui-store.ts'
import { InspectorSelect, type InspectorSelectItem } from './inspector-select.tsx'
import { ToolButton } from './tool-button.tsx'

export function RigReviewTool() {
  const doc = useEditorState((s) => s.doc)
  const selection = useEditorState((s) => s.selection)
  const clipId = useEditorState((s) => s.playhead.clipId)
  const loading = useUi((s) => s.loading)
  const setupId = useUi((s) => s.rigSetup?.characterId)
  const activeId = doc.clips.find((clip) => clip.id === clipId)?.characterId
  const preferredId = setupId ?? selection.joints[0]?.characterId ?? activeId
  const character =
    doc.characters.find(({ id }) => id === preferredId) ??
    doc.characters.find((item) => !item.rig?.confirmed) ??
    doc.characters[0]
  if (!character) return null
  const label = character.rig?.confirmed ? 'Rig Mapping' : 'Rig Setup'

  return (
    <ToolButton
      label={label}
      icon="rigMapping"
      pressed={setupId === character.id}
      blocked={loading ? 'Wait for the import to finish' : undefined}
      onClick={() => openRigSetup(character)}
    />
  )
}

function goToStep(step: number | null) {
  updateRigSetup({ step, previewRole: null, pickRole: null, chainPick: null, error: null })
}

export function RigSetupGuide({
  character,
  setup,
  guideRef,
  returnFocus,
}: {
  character: Character
  setup: RigSetupDraft
  guideRef: Ref<HTMLElement>
  returnFocus(): void
}) {
  const { skeleton } = character
  const { step, joints, chains, confirmedSteps = [] } = setup
  const heading = useRef<HTMLHeadingElement>(null)
  const current = step === null ? null : rigSetupSteps[step]!
  const reviewing = step === reviewStep
  const matched = RIG_ROLES.filter((role) => joints[role] !== undefined).length
  // A rig needs a humanoid pick or a chain, the same as confirming it does.
  const valid =
    (matched > 0 || chains.length > 0) &&
    validRigPicks(skeleton, joints) &&
    validChains(skeleton, joints, chains)
  const jointNames = new Map<string, number>()
  for (const { name } of skeleton.joints) jointNames.set(name, (jointNames.get(name) ?? 0) + 1)

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [step])

  return (
    <section
      ref={guideRef}
      aria-label="Rig setup"
      data-rig-guide
      className="rig-guide rig-guide-palette"
    >
      <header className="flex min-h-8 items-center gap-0.5 px-2">
        {current && (
          <button
            type="button"
            className="shell-action size-5 p-0"
            aria-label="Back to Rig Setup"
            title="Back to Rig Setup"
            onClick={() => goToStep(null)}
          >
            <span className="rotate-180">
              <Icon name="chevronRight" size={14} />
            </span>
          </button>
        )}
        <h2 ref={heading} tabIndex={-1} className="px-1 font-medium outline-none">
          {current?.title ?? 'Rig Setup'}
        </h2>
        <button
          type="button"
          className="shell-action ms-auto h-5 px-1.5"
          onClick={() => {
            if (character.rig?.confirmed) closeRigSetup()
            else skipRigSetup(character)
            returnFocus()
          }}
        >
          {character.rig?.confirmed ? 'Cancel' : 'Skip'}
        </button>
      </header>
      <div key={step} className="min-h-0 overflow-auto overscroll-contain px-1 pb-1">
        {!current ? (
          rigSetupSteps.map(({ title, roles }, index) => {
            const group: readonly RigRole[] = index === reviewStep ? RIG_ROLES : roles
            const count = group.filter((role) => joints[role] !== undefined).length
            const confirmed = confirmedSteps.includes(index)
            const summary =
              index === chainsStep
                ? `${chains.length} ${chains.length === 1 ? 'chain' : 'chains'}`
                : `${count} of ${group.length} joints matched`
            return (
              <button
                type="button"
                className="rig-guide-row"
                key={title}
                aria-description={`${confirmed ? 'Confirmed. ' : ''}${summary}`}
                onClick={() => goToStep(index)}
              >
                <span className="rig-guide-check" aria-hidden="true">
                  <span className="rig-guide-box" data-checked={confirmed || undefined}>
                    {confirmed && <Icon name="checkmarkFilled" size={18} />}
                  </span>
                </span>
                {title}
                <Icon name="chevronRight" size={14} className="ms-auto" />
              </button>
            )
          })
        ) : reviewing ? (
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 px-2 pt-1">
            {RIG_ROLES.map((role) => {
              const joint = joints[role]
              const name =
                joint === undefined ? 'Unmapped' : (skeleton.joints[joint]?.name ?? 'Unmapped')
              return (
                <Fragment key={role}>
                  <dt className="text-muted">{controlLabel(undefined, role)}</dt>
                  <dd className="truncate text-right" title={name}>
                    {name}
                  </dd>
                </Fragment>
              )
            })}
            {chains.map((chain) => {
              const count = chainJoints(skeleton, chain.root, chain.tip)?.length ?? 0
              return (
                <Fragment key={chain.id}>
                  <dt className="truncate text-muted" title={chain.name}>
                    {chain.name}
                  </dt>
                  <dd className="text-right">
                    {count} {count === 1 ? 'joint' : 'joints'}
                  </dd>
                </Fragment>
              )
            })}
          </dl>
        ) : step === chainsStep ? (
          <RigChainList character={character} setup={setup} />
        ) : (
          <div className="grid gap-2 px-1 pt-1 pb-1">
            {current.roles.map((role) => (
              <RigJointField
                key={role}
                role={role}
                character={character}
                setup={setup}
                jointNames={jointNames}
              />
            ))}
          </div>
        )}
      </div>
      {step !== null && (
        <button
          type="button"
          className="rig-guide-primary shell-action mt-2 me-2 mb-2 h-5 gap-0.5 justify-self-end px-1.5"
          disabled={reviewing && !valid}
          onClick={() => {
            if (reviewing) {
              finishRigSetup()
              returnFocus()
            } else confirmRigSetupStep()
          }}
        >
          {reviewing ? 'Confirm Rig' : confirmedSteps.includes(step) ? 'Next' : 'Confirm & Next'}
          {!reviewing && <Icon name="chevronRight" size={14} />}
        </button>
      )}
    </section>
  )
}

function RigJointField({
  role,
  character,
  setup,
  jointNames,
}: {
  role: RigRole
  character: Character
  setup: RigSetupDraft
  jointNames: ReadonlyMap<string, number>
}) {
  const id = useId()
  const { skeleton } = character
  const { joints, pickRole, error } = setup
  const label = controlLabel(undefined, role)
  const picking = pickRole === role
  const items: InspectorSelectItem<string>[] = [{ value: '', label: 'Unmapped' }]
  for (const [index, { id: jointId, name, parent }] of skeleton.joints.entries()) {
    if (!canMapJoint(skeleton, role, index)) continue
    items.push({
      value: String(index),
      label:
        (jointNames.get(name) ?? 0) > 1
          ? `${name} (${skeleton.joints[parent]?.name ?? 'root'}, ${jointId})`
          : name,
      disabled: RIG_ROLES.some((other) => other !== role && joints[other] === index),
    })
  }
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="px-0.5 text-[11px] text-muted">
        {label}
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] rounded-md bg-raised">
        <InspectorSelect
          id={id}
          rigGuide
          label={label}
          items={items}
          value={String(joints[role] ?? '')}
          onFocus={() => {
            if (!pickRole) updateRigSetup({ previewRole: role, error: null })
          }}
          onChange={(next) => assignRigJoint(role, next === '' ? undefined : Number(next))}
        />
        <button
          type="button"
          title={`Pick ${label.toLowerCase()} in viewport`}
          aria-label={`Pick ${label.toLowerCase()} in viewport`}
          aria-pressed={picking}
          className="rig-guide-pick shell-action size-7 rounded-s-none border-s border-control-divider p-0"
          onClick={() =>
            updateRigSetup({ previewRole: role, pickRole: picking ? null : role, error: null })
          }
        >
          <Icon name="eyedropper" size={16} />
        </button>
      </div>
      {picking && error && (
        <p role="alert" className="px-0.5 text-[var(--rig-guide-error)]">
          {error}
        </p>
      )}
    </div>
  )
}

/** A chain turns ring by ring, or solves as an IK limb when it has two bones and at most one joint above them. */
function chainKinds(joints: number): InspectorSelectItem<'fk' | NonNullable<RigChain['end']>>[] {
  const limb = joints >= MIN_LIMB_JOINTS && joints <= MAX_LIMB_JOINTS
  return [
    { value: 'fk', label: 'FK rings' },
    { value: 'foot', label: 'IK foot', disabled: !limb },
    { value: 'hand', label: 'IK hand', disabled: !limb },
  ]
}

function RigChainList({ character, setup }: { character: Character; setup: RigSetupDraft }) {
  const { skeleton } = character
  const { chains, chainPick, error } = setup
  const jointName = (joint: number) => skeleton.joints[joint]?.name ?? 'Missing joint'
  return (
    <div className="grid gap-1 px-1 pt-1 pb-1">
      <div className="flex min-h-7 items-center gap-1 px-0.5">
        <p className="min-w-0 flex-1 text-[11px] text-muted" aria-live="polite">
          {chainPick
            ? chainPick.root === null
              ? 'Click the first joint of the chain.'
              : `From ${jointName(chainPick.root)}. Click the last joint.`
            : 'Fingers, toes, a tail or an extra leg. Two or three bones can solve as IK.'}
        </p>
        <button
          type="button"
          title={chainPick ? 'Stop Adding Chain' : 'Add Chain'}
          aria-label={chainPick ? 'Stop Adding Chain' : 'Add Chain'}
          aria-pressed={chainPick !== null}
          className="rig-guide-pick shell-action size-7 shrink-0 p-0"
          onClick={toggleChainPick}
        >
          <ActionIcon name="addChain" size={16} />
        </button>
      </div>
      {error && (
        <p role="alert" className="px-0.5 text-[var(--rig-guide-error)]">
          {error}
        </p>
      )}
      {chains.length ? (
        <ul aria-label="Chains" className="grid gap-0.5">
          {chains.map((chain) => {
            const joints = chainJoints(skeleton, chain.root, chain.tip) ?? []
            const span =
              chain.root === chain.tip
                ? jointName(chain.root)
                : `${jointName(chain.root)} to ${jointName(chain.tip)}`
            return (
              <li
                key={chain.id}
                className="flex min-h-8 min-w-0 items-center gap-1 rounded-md bg-raised ps-2"
              >
                <div className="min-w-0 flex-1 py-1">
                  <p className="truncate" title={chain.name}>
                    {chain.name}
                  </p>
                  <p className="truncate text-[11px] text-muted" title={span}>
                    {joints.length} {joints.length === 1 ? 'joint' : 'joints'} · {span}
                  </p>
                </div>
                <div className="grid w-28 shrink-0">
                  <InspectorSelect
                    label={`How ${chain.name} solves`}
                    items={chainKinds(joints.length)}
                    value={chain.end ?? 'fk'}
                    onChange={(kind) => setRigChainEnd(chain.id, kind === 'fk' ? undefined : kind)}
                  />
                </div>
                <button
                  type="button"
                  title={`Remove ${chain.name}`}
                  aria-label={`Remove ${chain.name}`}
                  className="shell-action size-7 shrink-0 p-0"
                  onClick={() => removeRigChain(chain.id)}
                >
                  <ActionIcon name="removeChain" size={16} />
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="px-0.5 py-1 text-[11px] text-muted">No chains yet.</p>
      )}
    </div>
  )
}
