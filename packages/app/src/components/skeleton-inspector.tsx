import { worldRest, type Vec3 } from '@dilemma/core'
import { useMemo } from 'react'
import { useEditorState } from '../editor.ts'
import {
  moveSelectedJoint,
  renameSelectedJoint,
  reparentSelectedJoint,
  sameSkeletonSelection,
  skeletonSelection,
} from '../skeleton-tools.ts'
import { InspectorSelect } from './inspector-select.tsx'
import { NumberField } from './number-field.tsx'

const ROOT = '-1'
const AXES = ['X', 'Y', 'Z'] as const

/**
 * The first selected joint of a skeleton made in Dilemma: its name, parent and place in the
 * world. The joint tools are in the top toolbar.
 */
export function SkeletonProperties() {
  const selection = useEditorState(skeletonSelection, sameSkeletonSelection)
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
  return (
    <section aria-label="Skeleton" className="space-y-2 border-t border-line px-2 py-2">
      <h3 className="text-[11px] font-medium text-muted">Skeleton</h3>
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
