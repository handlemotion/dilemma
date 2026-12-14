import {
  layerTransformClips,
  addCharacter,
  isAuthoredSkeleton,
  primitiveShape,
  type PrimitiveShape,
  type Skeleton,
} from '@dilemma/core'
import {
  createPrimitive,
  primitiveAssets,
  exportGlb,
  loadCharacter,
  skeletonAssets,
  type CharacterAssets,
} from '@dilemma/io'
import { compileClip, compileSkeleton, createPose, placeOnParent, solvePose } from '@dilemma/solve'
import { activeClip, selectJoints } from './animation.ts'
import { autosaver, type Autosaver } from './autosave.ts'
import { bridge } from './bridge.ts'
import { rememberBrowserSource } from './browser-session.ts'
import { editor } from './editor.ts'
import { parentPoses, sceneCollisions } from './parent-poses.ts'
import { activeViewport } from './components/viewport-panel.tsx'
import { closeRigSetup, openRigSetup } from './rig-setup.ts'
import { useUi } from './ui-store.ts'
import { FBX_BAKE_FPS, type OpenedFile, type OpenedProject } from '../electron/ipc.ts'

let observedDoc = editor.getState().doc
let savedProject = JSON.stringify(observedDoc)
let fileQueue = Promise.resolve()
/** Keeps unsaved work in the app's recovery file. Starts once a launch's recovery is settled. */
let autosave: Autosaver | null = null

/** Compares the open document with the saved one, which costs a serialization of the whole document. */
function settleDirty() {
  const dirty = JSON.stringify(observedDoc) !== savedProject
  if (dirty === useUi.getState().projectDirty) return
  useUi.setState({ projectDirty: dirty })
  if (dirty) autosave?.edited()
  else autosave?.saved()
}
let settling: ReturnType<typeof setTimeout> | undefined
const unsubscribeProject = editor.subscribe(({ doc }) => {
  if (doc === observedDoc) return
  observedDoc = doc
  // An edit marks the project changed at once. Whether it is back to what was saved, as after an
  // undo, is worked out a moment later, off the path of the edit.
  if (!useUi.getState().projectDirty) useUi.setState({ projectDirty: true })
  autosave?.edited()
  clearTimeout(settling)
  settling = setTimeout(settleDirty, 250)
})
const unsubscribeDirty = useUi.subscribe((ui, before) => {
  if (ui.projectPath !== before.projectPath) bridge?.setProjectPath(ui.projectPath)
  if (ui.projectDirty === before.projectDirty) return
  bridge?.setDirty(ui.projectDirty)
  // Back to what was saved, by undo or by opening another project: nothing is left to recover.
  if (!ui.projectDirty && autosave) bridge?.discardRecovery()
})
import.meta.hot?.dispose(() => {
  unsubscribeProject()
  unsubscribeDirty()
  autosave?.stop()
})

/**
 * Offer back work kept from a session that did not end cleanly, then keep unsaved work aside
 * from here on, and save first when the window asks to close.
 */
export async function protectWork(): Promise<void> {
  const desktop = bridge
  if (!desktop) return
  desktop.setDirty(useUi.getState().projectDirty)
  desktop.onSaveBeforeClose(async () => {
    await saveProject()
    return !useUi.getState().projectDirty
  })
  try {
    const recovered = await desktop.recover()
    if (recovered) {
      await openProject(recovered, { recovered: true })
      const loaded = useUi.getState().projectDirty
      const aside = await desktop.recovered(loaded)
      if (aside) {
        const ui = useUi.getState()
        ui.setError(
          `${ui.error ?? 'Could not restore unsaved work.'} The unsaved work was kept in ${aside}.`,
        )
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // (without the "Error invoking remote method" Electron puts before errors from main)
    useUi
      .getState()
      .setError(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  } finally {
    autosave ??= autosaver(() => {
      const ui = useUi.getState()
      if (ui.projectDirty) desktop.autosave(editor.getState().doc, ui.projectPath)
    })
  }
}

function fileOperation(activity: string, run: () => Promise<void>): Promise<void> {
  fileQueue = fileQueue.then(async () => {
    const ui = useUi.getState()
    ui.setLoading(activity)
    ui.setError(null)
    try {
      await run()
    } catch (error) {
      ui.setError(error instanceof Error ? error.message : String(error))
    } finally {
      ui.setLoading(null)
    }
  })
  return fileQueue
}

const PRIMITIVE_NAMES: Record<PrimitiveShape, string> = {
  cube: 'Cube',
  sphere: 'Sphere',
  camera: 'Camera',
}

/** A camera starts where the view is and the viewport looks through it, ready to frame the shot. */
export function addPrimitive(shape: PrimitiveShape) {
  const { doc } = editor.getState()
  const base = PRIMITIVE_NAMES[shape]
  let name: string = base
  for (let n = 2; doc.characters.some((c) => c.name === name); n++) name = `${base} ${n}`
  const view = shape === 'camera' ? activeViewport()?.viewTransform() : undefined
  const character = createPrimitive(
    shape,
    name,
    view && { translation: view.translation, rotation: view.rotation, scale: [1, 1, 1] },
  )
  const clip = {
    id: crypto.randomUUID(),
    name,
    characterId: character.id,
    ...doc.sceneTiming,
    tracks: [],
  }
  const ui = useUi.getState()
  ui.setPlaying(false)
  closeRigSetup()
  ui.addAssets(character.id, primitiveAssets(character))
  editor.run(addCharacter(character, [clip]))
  selectJoints([{ characterId: character.id, joint: 0 }])
  ui.setTimelineObjectExpanded(character.id, true)
  ui.setTransformMode('translate')
  if (shape === 'camera') ui.setViewportSettings({ viewCamera: character.id })
}

export function importCharacter(file?: File | OpenedFile): Promise<void> {
  return fileOperation('Importing character…', async () => {
    const browserFile = !bridge && file instanceof File ? file : null
    const browserUrl = browserFile ? URL.createObjectURL(browserFile) : null
    try {
      const opened =
        file && !(file instanceof File)
          ? file
          : file
            ? bridge
              ? await bridge.openDroppedFile(file)
              : { url: browserUrl!, name: file.name, path: file.name }
            : await bridge?.openCharacter()
      if (!opened) return
      const imported = await loadCharacter(opened.url, opened.name, {
        name: opened.name.replace(/\.(glb|gltf|fbx)$/i, ''),
      })
      imported.character.source.uri = opened.path
      // Assets first, so the viewport has the mesh when the document arrives.
      useUi.getState().addAssets(imported.character.id, imported.assets)
      if (browserFile) rememberBrowserSource(imported.character.id, browserFile)
      editor.run(addCharacter(imported.character, layerTransformClips(imported.clips)))
      openRigSetup(imported.character)
    } finally {
      if (browserUrl) URL.revokeObjectURL(browserUrl)
    }
  })
}

export function saveProject(saveAs = false): Promise<void> {
  return fileOperation('Saving project…', async () => {
    const { doc } = editor.getState()
    const ui = useUi.getState()
    const file = await bridge?.saveProject(doc, ui.projectPath, saveAs)
    if (!file) return
    savedProject = JSON.stringify(doc)
    const dirty = observedDoc !== doc && JSON.stringify(observedDoc) !== savedProject
    useUi.setState({ projectPath: file, projectDirty: dirty })
    if (dirty) autosave?.edited()
    else autosave?.saved()
  })
}

/**
 * Open a project: `given`, or one the user picks. Recovered work stays unsaved until the user
 * saves it.
 */
export function openProject(
  given?: OpenedProject,
  { recovered = false }: { recovered?: boolean } = {},
): Promise<void> {
  return fileOperation('Opening project…', async () => {
    const opened = given ?? (await bridge?.openProject())
    if (!opened) return
    const { doc, sources } = opened
    const assets = new Map<string, CharacterAssets>()
    const characters = await Promise.all(
      doc.characters.map(async (character, i) => {
        if (isAuthoredSkeleton(character)) {
          assets.set(character.id, skeletonAssets(character))
          return character
        }
        if (primitiveShape(character.source.uri)) {
          assets.set(character.id, primitiveAssets(character))
          return character
        }
        const source = sources[i]!
        const imported = await loadCharacter(source.url, source.path, {
          id: character.id,
          name: character.name,
          skipAnimations: true,
        })
        if (!sameSkeleton(imported.character.skeleton, character.skeleton)) {
          throw new Error(`The source skeleton has changed for ${character.name}: ${source.path}`)
        }
        assets.set(character.id, imported.assets)
        return { ...character, source: { uri: source.path } }
      }),
    )
    const current = editor.getState().doc
    if (
      !recovered &&
      JSON.stringify(current) !== savedProject &&
      !window.confirm('Open this project and discard unsaved changes?')
    )
      return
    const restored = { ...doc, characters }
    const ui = useUi.getState()
    ui.setPlaying(false)
    ui.setTransformDraft(null)
    ui.setTimelineRange(null)
    ui.setSelectedContact(null)
    closeRigSetup()
    ui.setWorkArea(null)
    ui.setAssets(assets)
    savedProject = recovered ? '' : JSON.stringify(restored)
    editor.load(restored)
    ui.setProjectPath(opened.path)
  })
}

function sameSkeleton(source: Skeleton, saved: Skeleton): boolean {
  return (
    source.joints.length === saved.joints.length &&
    source.joints.every((joint, index) => {
      const previous = saved.joints[index]!
      const { translation, rotation, scale } = joint.rest
      const channels = [previous.rest.translation, previous.rest.rotation, previous.rest.scale]
      return (
        joint.name === previous.name &&
        joint.parent === previous.parent &&
        [translation, rotation, scale].every((values, channel) =>
          values.every((value, i) => Math.abs(value - channels[channel]![i]!) < 1e-6),
        )
      )
    })
  )
}

export function exportAnimation(format: 'glb' | 'fbx' = 'glb'): Promise<void> {
  return fileOperation(`Exporting ${format.toUpperCase()}…`, async () => {
    const clip = activeClip()
    if (!clip) return
    const character = editor
      .getState()
      .doc.characters.find((entry) => entry.id === clip.characterId)
    const assets = useUi.getState().assets.get(clip.characterId)
    if (!character || !assets) throw new Error('The clip has no loaded character.')
    const skeleton = compileSkeleton(character.skeleton, character.rig)
    const compiled = compileClip(clip, skeleton)
    const pose = createPose(skeleton)
    const parents = parentPoses(editor.getState())
    // Collisions bake into the export, so the file plays as the viewport shows it.
    const collisions = sceneCollisions(editor.getState(), character, clip, skeleton)
    const bake = format === 'fbx' ? { ...clip, fps: FBX_BAKE_FPS } : clip
    const bytes = await exportGlb(assets, bake, (frame) => {
      solvePose(skeleton, compiled, frame, pose)
      placeOnParent(skeleton, compiled, frame, pose, parents)
      collisions?.(frame, pose)
      return pose.local
    })
    if (format === 'fbx') {
      await bridge?.exportFbx(bytes, clip.name, clip.fps, clip.end - clip.start)
    } else {
      await bridge?.exportGlb(bytes, clip.name)
    }
  })
}
