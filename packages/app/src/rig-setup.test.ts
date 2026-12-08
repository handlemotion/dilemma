import { addCharacter, buildRig, emptyDocument, type Character } from '@dilemma/core'
import { afterEach, expect, it } from 'vitest'
import { editor } from './editor.ts'
import {
  assignRigJoint,
  closeRigSetup,
  confirmRigSetupStep,
  finishRigSetup,
  openRigSetup,
  chainsStep,
  pickRigJoint,
  removeRigChain,
  reviewStep,
  setRigChainEnd,
  toggleChainPick,
  updateRigSetup,
} from './rig-setup.ts'
import { useUi } from './ui-store.ts'

const character: Character = {
  id: 'asset',
  name: 'Character',
  source: { uri: 'asset.glb' },
  skeleton: {
    joints: ['pelvis', 'j1', 'j2', 'j3'].map((name, index) => ({
      id: `j${index}`,
      name,
      parent: index - 1,
      rest: { translation: [0, 0.3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    })),
  },
}

afterEach(() => {
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

it('keeps partial rig setup in the draft until a single undoable confirmation', () => {
  editor.run(addCharacter(character))
  const imported = editor.getState().doc
  openRigSetup(character)
  assignRigJoint('spine/chest', 0)
  expect(useUi.getState().rigSetup?.error).toContain('already assigned')
  updateRigSetup({ pickRole: 'leg.L/ik' })
  pickRigJoint({ characterId: character.id, joint: 1 })
  expect(useUi.getState().rigSetup?.pickRole).toBe('leg.L/ik')
  expect(useUi.getState().rigSetup?.joints['leg.L/ik']).toBeUndefined()
  pickRigJoint({ characterId: character.id, joint: 3 })
  expect(useUi.getState().rigSetup?.joints).toEqual({ 'spine/hips': 0, 'leg.L/ik': 3 })
  expect(editor.getState().doc).toBe(imported)
  finishRigSetup()
  expect(editor.getState().doc.characters[0]?.rig).toEqual(
    buildRig(character.skeleton, { 'spine/hips': 0, 'leg.L/ik': 3 }),
  )
  expect(useUi.getState().rigSetup).toBeNull()
  expect(editor.getState().selection.joints[0]?.control).toBe('spine/hips')
  expect(editor.undo()).toBe(true)
  expect(editor.getState().doc).toEqual(imported)
})

it('discarding revised matches preserves the saved rig, and undoing import closes setup', () => {
  const confirmed: Character = {
    ...character,
    rig: buildRig(character.skeleton, { 'spine/hips': 0, 'leg.L/ik': 3 }),
  }
  editor.run(addCharacter(confirmed))
  const before = editor.getState().doc
  openRigSetup(confirmed)
  assignRigJoint('leg.L/ik', undefined)
  closeRigSetup()
  expect(editor.getState().doc).toBe(before)
  openRigSetup(confirmed)
  expect(useUi.getState().rigSetup?.joints['leg.L/ik']).toBe(3)
  expect(useUi.getState().rigSetup?.confirmedSteps).toEqual([0, 2, reviewStep])
  assignRigJoint('leg.L/ik', undefined)
  expect(useUi.getState().rigSetup?.confirmedSteps).toEqual([0])
  expect(editor.undo()).toBe(true)
  expect(useUi.getState().rigSetup).toBeNull()
})

it('confirms the current section and advances only when a section is open', () => {
  editor.run(addCharacter(character))
  openRigSetup(character)
  expect(useUi.getState().rigSetup?.joints['spine/hips']).toBe(0)
  confirmRigSetupStep()
  expect(useUi.getState().rigSetup?.confirmedSteps).toEqual([])
  assignRigJoint('leg.L/ik', 3)
  updateRigSetup({ step: 0 })
  confirmRigSetupStep()
  expect(useUi.getState().rigSetup).toMatchObject({ confirmedSteps: [0], step: 1 })
  updateRigSetup({ step: 2 })
  confirmRigSetupStep()
  confirmRigSetupStep()
  confirmRigSetupStep()
  expect(useUi.getState().rigSetup).toMatchObject({
    confirmedSteps: [0, 2, chainsStep],
    step: reviewStep,
  })
  assignRigJoint('leg.L/ik', 3)
  expect(useUi.getState().rigSetup?.confirmedSteps).toEqual([0, 2, chainsStep])
  assignRigJoint('leg.L/ik', undefined)
  expect(useUi.getState().rigSetup?.confirmedSteps).toEqual([0, chainsStep])
})

it('adds a chain from two picks in either order and fits it on confirmation', () => {
  editor.run(addCharacter(character))
  openRigSetup(character)
  expect(useUi.getState().rigSetup?.joints['spine/hips']).toBe(0)
  updateRigSetup({ step: chainsStep })
  toggleChainPick()
  // The hips already have a control, so a chain cannot start there.
  pickRigJoint({ characterId: 'asset', joint: 0 })
  pickRigJoint({ characterId: 'asset', joint: 1 })
  expect(useUi.getState().rigSetup?.error).toContain('another control')
  expect(useUi.getState().rigSetup?.chainPick).toEqual({ root: null })
  pickRigJoint({ characterId: 'asset', joint: 2 })
  pickRigJoint({ characterId: 'asset', joint: 1 })
  const setup = useUi.getState().rigSetup!
  expect(setup.chains).toEqual([{ id: 'j1', name: 'j1', root: 1, tip: 2 }])
  expect(setup.chainPick).toBeNull()

  finishRigSetup()
  const rig = editor.getState().doc.characters[0]?.rig
  expect(rig?.components.at(-1)).toEqual({
    id: 'j1',
    type: 'chain',
    name: 'j1',
    joints: [1, 2],
  })
  expect(editor.undo()).toBe(true)
  expect(editor.getState().doc.characters[0]?.rig).toBeUndefined()

  openRigSetup(character)
  updateRigSetup({ step: chainsStep })
  toggleChainPick()
  pickRigJoint({ characterId: 'asset', joint: 1 })
  pickRigJoint({ characterId: 'asset', joint: 2 })
  removeRigChain('j1')
  expect(useUi.getState().rigSetup?.chains).toEqual([])
})

it('fits a picked chain as an IK leg, and only when it has two bones', () => {
  editor.run(addCharacter(character))
  openRigSetup(character)
  updateRigSetup({ step: chainsStep })
  toggleChainPick()
  pickRigJoint({ characterId: 'asset', joint: 1 })
  pickRigJoint({ characterId: 'asset', joint: 2 })
  setRigChainEnd('j1', 'foot')
  expect(useUi.getState().rigSetup?.error).toMatch(/two bones/)
  expect(useUi.getState().rigSetup?.chains[0]?.end).toBeUndefined()

  removeRigChain('j1')
  assignRigJoint('leg.L/ik', undefined)
  toggleChainPick()
  pickRigJoint({ characterId: 'asset', joint: 1 })
  pickRigJoint({ characterId: 'asset', joint: 3 })
  setRigChainEnd('j1', 'foot')
  expect(useUi.getState().rigSetup?.error).toBeNull()
  finishRigSetup()
  const rig = editor.getState().doc.characters[0]?.rig
  expect(rig?.components.at(-1)).toEqual({
    id: 'j1',
    type: 'limb',
    name: 'j1',
    joints: [1, 2, 3],
    end: 'foot',
  })
})
