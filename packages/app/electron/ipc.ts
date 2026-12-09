/** Shared between main, preload and renderer. Types and constants only. */
import type { DilemmaDocument } from '@dilemma/core'

export const ASSET_SCHEME = 'dilemma-asset'
export const FBX_BAKE_FPS = 30

export const Channels = {
  openCharacter: 'dilemma:open-character',
  allowFile: 'dilemma:allow-file',
  openProject: 'dilemma:open-project',
  saveProject: 'dilemma:save-project',
  exportGlb: 'dilemma:export-glb',
  exportFbx: 'dilemma:export-fbx',
  menu: 'dilemma:menu',
  openFile: 'dilemma:open-file',
  autosave: 'dilemma:autosave',
  dirty: 'dilemma:dirty',
  recover: 'dilemma:recover',
  recovered: 'dilemma:recovered',
  discardRecovery: 'dilemma:discard-recovery',
  saveBeforeClose: 'dilemma:save-before-close',
  savedBeforeClose: 'dilemma:saved-before-close',
  projectPath: 'dilemma:project-path',
  openProjectFile: 'dilemma:open-project-file',
} as const

export type MenuAction =
  | 'open'
  | 'openProject'
  | 'saveProject'
  | 'saveProjectAs'
  | 'exportGlb'
  | 'exportFbx'
  | 'selectAll'
  | 'undo'
  | 'redo'
  | 'frame'
  | 'newLayer'
  | 'deleteLayer'
  | 'duplicateLayer'
  | 'keySelection'
  | 'toggleAnimatedProperties'
  | 'deleteKeys'
  | 'eulerFilter'
  | 'togglePlayback'
  | 'toggleLoopPlayback'
  | 'togglePlayEveryFrame'

export interface OpenedFile {
  path: string
  /** A dilemma-asset:// URL the renderer can load, with sibling buffers and textures. */
  url: string
  name: string
}

export interface OpenedProject {
  /** Null for recovered work that was never saved to a project file. */
  path: string | null
  doc: DilemmaDocument
  sources: (OpenedFile | null)[]
}

export interface DilemmaBridge {
  platform: string
  openCharacter(): Promise<OpenedFile | null>
  /** For drag and drop: turns a dropped File into a loadable URL. */
  openDroppedFile(file: File): Promise<OpenedFile>
  openProject(): Promise<OpenedProject | null>
  saveProject(
    document: DilemmaDocument,
    path: string | null,
    saveAs: boolean,
  ): Promise<string | null>
  exportGlb(bytes: ArrayBuffer, name: string): Promise<string | null>
  exportFbx(
    bytes: ArrayBuffer,
    name: string,
    fps: number,
    lastFrame: number,
  ): Promise<string | null>
  onMenu(listener: (action: MenuAction) => void): () => void
  /** Files the main process asks the window to open, such as DILEMMA_OPEN at launch. */
  onOpenFile(listener: (file: OpenedFile) => void): () => void
  /** Projects the main process asks the window to open, such as the one open before an update. */
  onOpenProject(listener: (project: OpenedProject) => void): () => void
  /** Tell the main process which project file the window has open, so an update can reopen it. */
  setProjectPath(path: string | null): void
  /** Keep unsaved work in the app's recovery file. Never writes the project file. */
  autosave(document: DilemmaDocument, path: string | null): void
  /** Tell the window whether there is unsaved work, so closing it asks first. */
  setDirty(dirty: boolean): void
  /** Work kept from a session that did not end cleanly, if the user chooses to restore it. */
  recover(): Promise<OpenedProject | null>
  /** Whether recovered work loaded. If not, it is set aside: resolves where, or null. */
  recovered(loaded: boolean): Promise<string | null>
  /** The work is back to what was saved: drop what autosave kept. */
  discardRecovery(): void
  /** Save before the window closes. The listener resolves whether the work is now saved. */
  onSaveBeforeClose(listener: () => Promise<boolean>): () => void
}
