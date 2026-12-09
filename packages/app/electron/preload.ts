import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  Channels,
  type DilemmaBridge,
  type MenuAction,
  type OpenedFile,
  type OpenedProject,
} from './ipc.ts'

const bridge: DilemmaBridge = {
  platform: process.platform,
  openCharacter: () => ipcRenderer.invoke(Channels.openCharacter) as Promise<OpenedFile | null>,
  openDroppedFile: (file) =>
    ipcRenderer.invoke(Channels.allowFile, webUtils.getPathForFile(file)) as Promise<OpenedFile>,
  openProject: () => ipcRenderer.invoke(Channels.openProject),
  saveProject: (document, path, saveAs) =>
    ipcRenderer.invoke(Channels.saveProject, document, path, saveAs),
  exportGlb: (bytes, name) => ipcRenderer.invoke(Channels.exportGlb, bytes, name),
  exportFbx: (bytes, name, fps, lastFrame) =>
    ipcRenderer.invoke(Channels.exportFbx, bytes, name, fps, lastFrame),
  onMenu(listener) {
    const handler = (_event: IpcRendererEvent, action: MenuAction) => listener(action)
    ipcRenderer.on(Channels.menu, handler)
    return () => ipcRenderer.removeListener(Channels.menu, handler)
  },
  autosave: (document, path) => ipcRenderer.send(Channels.autosave, document, path),
  setDirty: (dirty) => ipcRenderer.send(Channels.dirty, dirty),
  setProjectPath: (path) => ipcRenderer.send(Channels.projectPath, path),
  recover: () => ipcRenderer.invoke(Channels.recover),
  recovered: (loaded) => ipcRenderer.invoke(Channels.recovered, loaded),
  discardRecovery: () => ipcRenderer.send(Channels.discardRecovery),
  onSaveBeforeClose(listener) {
    const handler = () =>
      void listener().then(
        (saved) => ipcRenderer.send(Channels.savedBeforeClose, saved),
        () => ipcRenderer.send(Channels.savedBeforeClose, false),
      )
    ipcRenderer.on(Channels.saveBeforeClose, handler)
    return () => ipcRenderer.removeListener(Channels.saveBeforeClose, handler)
  },
  onOpenFile(listener) {
    const handler = (_event: IpcRendererEvent, file: OpenedFile) => listener(file)
    ipcRenderer.on(Channels.openFile, handler)
    return () => ipcRenderer.removeListener(Channels.openFile, handler)
  },
  onOpenProject(listener) {
    const handler = (_event: IpcRendererEvent, project: OpenedProject) => listener(project)
    ipcRenderer.on(Channels.openProjectFile, handler)
    return () => ipcRenderer.removeListener(Channels.openProjectFile, handler)
  },
}

contextBridge.exposeInMainWorld('dilemma', bridge)
