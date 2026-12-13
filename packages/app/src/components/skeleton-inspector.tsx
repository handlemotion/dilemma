import { worldRest, type Vec3 } from '@dilemma/core'
import { useMemo } from 'react'
import { useEditorState } from '../editor.ts'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import {
  addChildJoint,
  insertJointAbove,
  mirrorSelectedJoints,
  moveSelectedJoint,
  orientSelectedJoints,
  removeSelectedJoints,
  renameSelectedJoint,
  reparentSelectedJoint,
  skeletonSelection,
} from '../skeleton-tools.ts'
import { InspectorSelect } from './inspector-select.tsx'
import { NumberField } from './number-field.tsx'

const ROOT = '-1'
const AXES = ['X', 'Y', 'Z'] as const

/**
 * Joint editing for a skeleton made in Dilemma: the first selected joint's name, parent and
 * place in the world, and the tools that add, split, remove, mirror and orient joints.
 */
export function SkeletonProperties() {
  const state = useEditorState()
  const selection = skeletonSelection(state)
  const skeleton = selection?.character.skeleton
  const worlds = useMemo(() => (skeleton ? worldRest(skeleton) : []), [skeleton])
  if (!selection || !skeleton) return null
  const { joints } = selection
  const index = joints[0]!
  const joint = skeleton.joints[index]!
  const below = new Set<number>([index])
  skeleton.joints.forEach(({ parent }, child) => below.has(parent) && below.add(child))
  const parents = [
    { value: ROOT, label: 'None (root)' },
    ...skeleton.joints.flatMap((candidate, at) =>
      below.has(at) ? [] : [{ value: String(at), label: candidate.name }],
    ),
  ]
  const position = worlds[index]!.translation
  const several = joints.length > 1
  return (
    <section aria-label="Skeleton" className="space-y-2 border-t border-line px-2 py-2">
      <h3 className="text-[11px] font-medium text-muted">Skeleton</h3>
      <div role="group" aria-label="Joint tools" className="flex items-center gap-0.5">
        <Tool
          label="Add Joint"
          tip="Add a joint below this one"
          icon="addJoint"
          onClick={addChildJoint}
        />
        <Tool
          label="Insert Joint"
          tip="Insert a joint halfway up the bone into this one"
          icon="insertJoint"
          disabled={joint.parent < 0}
          onClick={insertJointAbove}
        />
        <Tool
          label="Mirror Joints"
          tip="Mirror the selected joints and those below to the other side"
          icon="mirrorJoint"
          onClick={mirrorSelectedJoints}
        />
        <Tool
          label="Orient Joints"
          tip="Orient the selected joints and those below: Y down the bone, Z forward"
          icon="orientJoint"
          onClick={orientSelectedJoints}
        />
        <Tool
          label={several ? 'Remove Joints' : 'Remove Joint'}
          tip={several ? 'Remove the selected joints' : 'Remove this joint'}
          icon="removeChain"
          disabled={joints.length >= skeleton.joints.length}
          onClick={removeSelectedJoints}
        />
      </div>
      <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
        <span className="text-[11px] text-muted">Name</span>
        <input
          key={joint.id + joint.name}
          aria-label="Joint name"
          className="h-6 min-w-0 rounded-md bg-raised px-2 text-ink outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          defaultValue={joint.name}
          spellCheck={false}
          onBlur={(event) => {
            const name = event.currentTarget.value.trim()
            if (!name || name === joint.name || !renameSelectedJoint(name))
              event.currentTarget.value = joint.name
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.value = joint.name
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }}
        />
      </label>
      <div className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
        <span className="text-[11px] text-muted">Parent</span>
        <InspectorSelect
          label="Joint parent"
          value={String(joint.parent)}
          items={parents}
          onChange={(value) => reparentSelectedJoint(Number(value))}
        />
      </div>
      <div>
        <span className="text-[11px] text-muted">Position (m)</span>
        <div className="grid grid-cols-3 gap-1">
          {AXES.map((axis, at) => (
            <NumberField
              key={axis}
              label={`Joint position ${axis}`}
              prefix={axis}
              value={position[at]!}
              step={0.01}
              decimals={3}
              onCommit={(value) => {
                const next = [...position] as Vec3
                next[at] = value
                moveSelectedJoint(next)
              }}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

function Tool({
  label,
  tip,
  icon,
  disabled,
  onClick,
}: {
  label: string
  tip: string
  icon: ActionIconName
  disabled?: boolean
  onClick(): void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={tip}
      disabled={disabled}
      className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink disabled:opacity-50"
      onClick={onClick}
    >
      <ActionIcon name={icon} size={14} />
    </button>
  )
}
