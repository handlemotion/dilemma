import { migrate, primitiveShape } from '@dilemma/core'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  shell,
  type WebContents,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeWholeSoon } from './atomic.ts'
import { writeFbx } from './fbx.ts'
import { Recovery } from './recovery.ts'
import {
  ASSET_SCHEME,
  Channels,
  type MenuAction,
  type OpenedFile,
  type OpenedProject,
} from './ipc.ts'

const CHARACTER_EXTENSIONS = ['glb', 'gltf', 'fbx']
const PROJECT_FILTER = { name: 'Dilemma project', extensions: ['dilemma'] }

/** Folders the user opened a file from. The asset protocol serves nothing outside them. */
const allowedRoots = new Map<string, string>()
const projectFiles = new Set<string>()

protocol.registerSchemesAsPrivileged([
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])

async function allow(file: string): Promise<OpenedFile> {
  const resolved = path.resolve(file)
  const ext = path.extname(resolved).slice(1).toLowerCase()
  if (!CHARACTER_EXTENSIONS.includes(ext))
    throw new Error(`Dilemma opens .glb, .gltf and .fbx files, not .${ext}.`)
  if (!(await stat(resolved)).isFile()) throw new Error(`${resolved} is not a file.`)
  const actual = await realpath(resolved)
  const root = path.dirname(actual)
  const token = [...allowedRoots].find(([, dir]) => dir === root)?.[0] ?? randomUUID()
  allowedRoots.set(token, root)
  return {
    path: resolved,
    url: `${ASSET_SCHEME}://${token}/${encodeURIComponent(path.basename(actual))}`,
    name: path.basename(resolved),
  }
}

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return (
    Boolean(relative) &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

async function openProject(file: string): Promise<OpenedProject> {
  const doc = migrate(JSON.parse(await readFile(file, 'utf8')))
  const sources = await sourcesOf(doc, path.dirname(file))
  projectFiles.add(file)
  return { path: file, doc, sources }
}

/** The character files a document loads, with paths taken from `dir`. */
function sourcesOf(doc: OpenedProject['doc'], dir: string): Promise<OpenedProject['sources']> {
  return Promise.all(
    doc.characters.map(async (character) => {
      if (primitiveShape(character.source.uri)) return null
      const source = path.resolve(dir, character.source.uri)
      try {
        return await allow(source)
      } catch (error) {
        throw new Error(`Could not open the source for ${character.name}: ${source}`, {
          cause: error,
        })
      }
    }),
  )
}

/** Unsaved work kept aside in the app's own folder, never in the project file. */
const recovery = new Recovery(app.getPath('userData'))
/** Pages that last said they have unsaved work. */
const unsaved = new WeakSet<WebContents>()
/** Pages whose window is closing for good: they keep nothing aside any more. */
const released = new WeakSet<WebContents>()
/** Pages that chose to restore kept work and have not yet loaded it. */
const restoring = new WeakSet<WebContents>()
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

/** Ask the page to save. Resolves whether the work was saved. */
function saveFromPage(contents: WebContents): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (saved: boolean) => {
      ipcMain.removeListener(Channels.savedBeforeClose, reply)
      contents.removeListener('render-process-gone', gone)
      resolve(saved)
    }
    const reply = (event: Electron.IpcMainEvent, saved: unknown) => {
      if (event.sender === contents) finish(saved === true)
    }
    const gone = () => finish(false)
    ipcMain.on(Channels.savedBeforeClose, reply)
    contents.once('render-process-gone', gone)
    contents.send(Channels.saveBeforeClose)
  })
}

/** Whether the window may close: asks to save unsaved work, and ends the session cleanly. */
async function confirmClose(window: BrowserWindow, crashed: boolean): Promise<boolean> {
  // A page that crashed can't save: what it kept aside stays, to be offered at the next launch.
  if (crashed) return true
  const contents = window.webContents
  if (unsaved.has(contents)) {
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      message: 'Save changes before closing?',
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    })
    if (response === 2) return false
    if (response === 0 && !(await saveFromPage(contents))) return false
  }
  released.add(contents)
  // (work the page chose to restore but never loaded stays, to be offered again)
  if (!restoring.has(contents))
    await recovery.clear().catch((error: unknown) => console.error(error))
  return true
}

/** The window once its page has loaded, and the files asked for before then. */
let loaded: BrowserWindow | null = null
const waiting: string[] = []

/** Open a character file in the window: one passed on the command line, dropped on the Dock, or DILEMMA_OPEN. */
function openPath(file: string): void {
  if (!loaded || loaded.isDestroyed()) {
    waiting.push(file)
    return
  }
  const window = loaded
  void allow(file).then(
    (opened) => window.webContents.send(Channels.openFile, opened),
    (error: unknown) => console.error(error),
  )
}

/** The character files among a process's arguments. */
const filesIn = (argv: string[]) =>
  argv.filter((arg) => !arg.startsWith('-') && /\.(glb|gltf|fbx)$/i.test(arg))

function createWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#252528',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 12, y: 10 },
    autoHideMenuBar: !isMac,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  window.once('ready-to-show', () => window.show())
  // An app, not a page: the window never zooms, by pinch or by keys.
  window.webContents.on('did-finish-load', () => {
    window.webContents.setZoomFactor(1)
    void window.webContents.setVisualZoomLevelLimits(1, 1)
  })
  window.webContents.on('before-input-event', (event, input) => {
    if ((input.meta || input.control) && ['=', '+', '-', '_', '0'].includes(input.key))
      event.preventDefault()
  })
  window.webContents.once('did-finish-load', () => {
    loaded = window
    for (const file of waiting.splice(0)) openPath(file)
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  let crashed = false
  let asking = false
  let mayClose = false
  window.webContents.on('render-process-gone', () => {
    crashed = true
  })
  // A reloaded page is a new page: its own unsaved work is what the close prompt asks about.
  window.webContents.on('did-start-loading', () => {
    crashed = false
    unsaved.delete(window.webContents)
  })
  window.on('close', (event) => {
    if (mayClose) return
    event.preventDefault()
    if (asking) return
    asking = true
    void confirmClose(window, crashed).then((close) => {
      asking = false
      if (!close) {
        quitting = false
        return
      }
      mayClose = true
      if (quitting) app.quit()
      else window.close()
    })
  })

  const devServer = process.env['VITE_DEV_SERVER_URL']
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
  return window
}

function send(action: MenuAction): void {
  BrowserWindow.getFocusedWindow()?.webContents.send(Channels.menu, action)
}

function showExportDialog(name: string, format: 'glb' | 'fbx') {
  return dialog.showSaveDialog({
    title: `Export ${format.toUpperCase()}`,
    defaultPath: `${name.replace(/[\\/:]/g, '_') || 'Animation'}.${format}`,
    filters: [{ name: format === 'glb' ? 'Binary glTF' : 'FBX', extensions: [format] }],
  })
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin'
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: 'appMenu' as const }] : []),
      {
        label: 'File',
        submenu: [
          { label: 'Import Character…', accelerator: 'CmdOrCtrl+O', click: () => send('open') },
          {
            label: 'Open Project…',
            accelerator: 'Shift+CmdOrCtrl+O',
            click: () => send('openProject'),
          },
          { label: 'Save Project', accelerator: 'CmdOrCtrl+S', click: () => send('saveProject') },
          {
            label: 'Save Project As…',
            accelerator: 'Shift+CmdOrCtrl+S',
            click: () => send('saveProjectAs'),
          },
          { label: 'Export GLB…', click: () => send('exportGlb') },
          { label: 'Export FBX…', click: () => send('exportFbx') },
          { type: 'separator' },
          isMac ? { role: 'close' } : { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          // Undo and redo go to the document's command log, not the web contents.
          { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
          { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => send('redo') },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => send('selectAll') },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Timeline',
        submenu: [
          { label: 'Play / Pause', click: () => send('togglePlayback') },
          { label: 'Toggle Loop Playback', click: () => send('toggleLoopPlayback') },
          { label: 'Toggle Play Every Frame', click: () => send('togglePlayEveryFrame') },
          { type: 'separator' },
          { label: 'Add Animation Layer', click: () => send('newLayer') },
          { label: 'Duplicate Selected Layer', click: () => send('duplicateLayer') },
          { label: 'Delete Selected Layer', click: () => send('deleteLayer') },
          { label: 'Set Key', click: () => send('keySelection') },
          { label: 'Delete Selected Keys', click: () => send('deleteKeys') },
          { label: 'Euler Filter', click: () => send('eulerFilter') },
          { type: 'separator' },
          {
            label: 'Toggle Animated Properties Only',
            click: () => send('toggleAnimatedProperties'),
          },
        ],
      },
      { role: 'windowMenu' },
    ]),
  )
}

// Copyright (C) 2026 Glauber, AGPL-3.0-only: the single-instance handling below follows
// Enclose's apps/desktop/electron/main.ts (github.com/enclosedev/enclose at b2da08e).
// One app at a time: starting it again, as opening a file with it does, goes to the one
// that is open.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_event, argv) => {
  for (const file of filesIn(argv.slice(1))) openPath(file)
  const window = loaded ?? BrowserWindow.getAllWindows()[0]
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.focus()
})
// (on a Mac, before the app is ready too, where a file is what started it)
app.on('open-file', (event, file) => {
  event.preventDefault()
  openPath(file)
})
const initial = process.env['DILEMMA_OPEN']
if (initial) waiting.push(initial)
waiting.push(...filesIn(process.argv.slice(app.isPackaged ? 1 : 2)))

void app.whenReady().then(() => {
  protocol.handle(ASSET_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const root = allowedRoots.get(url.hostname)
      if (root && request.method === 'GET') {
        const file = path.resolve(root, decodeURIComponent(url.pathname.slice(1)))
        if (inside(root, file)) {
          const actual = await realpath(file)
          if (inside(root, actual) && (await stat(actual)).isFile()) {
            return await net.fetch(pathToFileURL(actual).toString())
          }
        }
      }
    } catch {
      return new Response('Not found', { status: 404 })
    }
    return new Response('Not found', { status: 404 })
  })

  ipcMain.handle(Channels.openCharacter, async (): Promise<OpenedFile | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Import Character',
      properties: ['openFile'],
      filters: [{ name: 'Character (glTF, FBX)', extensions: CHARACTER_EXTENSIONS }],
    })
    const file = result.filePaths[0]
    return result.canceled || !file ? null : allow(file)
  })
  ipcMain.handle(Channels.allowFile, (_event, file: unknown) => {
    if (typeof file !== 'string') throw new Error('Expected a file path.')
    return allow(file)
  })
  ipcMain.handle(Channels.openProject, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Open Project',
      properties: ['openFile'],
      filters: [PROJECT_FILTER],
    })
    const file = result.filePaths[0]
    return result.canceled || !file ? null : openProject(path.resolve(file))
  })
  ipcMain.handle(
    Channels.saveProject,
    async (_event, raw: unknown, current: unknown, saveAs: unknown) => {
      const doc = migrate(raw)
      let file = typeof current === 'string' && projectFiles.has(current) ? current : null
      if (!file || saveAs === true) {
        const result = await dialog.showSaveDialog({
          title: 'Save Project',
          defaultPath: file ?? 'Untitled.dilemma',
          filters: [PROJECT_FILTER],
        })
        if (result.canceled || !result.filePath) return null
        file = path.resolve(result.filePath)
      }
      const characters = doc.characters.map((character) => ({
        ...character,
        source: {
          uri: primitiveShape(character.source.uri)
            ? character.source.uri
            : path.relative(path.dirname(file), character.source.uri),
        },
      }))
      await writeWholeSoon(file, `${JSON.stringify({ ...doc, characters }, null, 2)}\n`)
      projectFiles.add(file)
      await recovery.clear().catch((error: unknown) => console.error(error))
      return file
    },
  )
  ipcMain.handle(Channels.exportGlb, async (_event, bytes: unknown, name: unknown) => {
    if (!(bytes instanceof ArrayBuffer) || typeof name !== 'string') {
      throw new Error('Expected a binary GLB and a clip name.')
    }
    const result = await showExportDialog(name, 'glb')
    if (result.canceled || !result.filePath) return null
    await writeWholeSoon(result.filePath, new Uint8Array(bytes))
    return result.filePath
  })
  ipcMain.handle(
    Channels.exportFbx,
    async (_event, bytes: unknown, name: unknown, fps: unknown, lastFrame: unknown) => {
      if (
        !(bytes instanceof ArrayBuffer) ||
        typeof name !== 'string' ||
        typeof fps !== 'number' ||
        !Number.isFinite(fps) ||
        fps <= 0 ||
        typeof lastFrame !== 'number' ||
        !Number.isSafeInteger(lastFrame) ||
        lastFrame < 0
      ) {
        throw new Error('Expected a baked GLB and valid clip timing.')
      }
      const result = await showExportDialog(name, 'fbx')
      if (result.canceled || !result.filePath) return null
      await writeFbx(result.filePath, bytes, name, fps, lastFrame)
      return result.filePath
    },
  )

  ipcMain.on(Channels.autosave, (event, raw: unknown, current: unknown) => {
    if (released.has(event.sender)) return
    let doc
    try {
      doc = migrate(raw)
    } catch (error) {
      console.error(error)
      return
    }
    const file = typeof current === 'string' && projectFiles.has(current) ? current : null
    recovery.keep(doc, file).catch((error: unknown) => console.error(error))
  })
  ipcMain.on(Channels.dirty, (event, dirty: unknown) => {
    if (dirty === true) unsaved.add(event.sender)
    else unsaved.delete(event.sender)
  })
  ipcMain.handle(Channels.recover, async (event): Promise<OpenedProject | null> => {
    const kept = await recovery.pending()
    if (!kept) return null
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = {
      type: 'warning' as const,
      message: 'Restore unsaved work?',
      detail: `${kept.projectPath ? `${path.basename(kept.projectPath)}, ` : ''}${new Date(kept.savedAt).toLocaleString()}`,
      buttons: ['Restore', 'Discard'],
      defaultId: 0,
      cancelId: 1,
    }
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options)
    if (response !== 0) {
      await recovery.clear()
      return null
    }
    restoring.add(event.sender)
    try {
      const doc = migrate(kept.doc)
      const dir = kept.projectPath ? path.dirname(kept.projectPath) : app.getPath('home')
      const sources = await sourcesOf(doc, dir)
      if (kept.projectPath) projectFiles.add(kept.projectPath)
      return { path: kept.projectPath, doc, sources }
    } catch (error) {
      restoring.delete(event.sender)
      const aside = await recovery.setAside()
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}${aside ? ` The unsaved work was kept in ${aside}.` : ''}`,
        { cause: error },
      )
    }
  })
  ipcMain.handle(Channels.recovered, async (event, done: unknown) => {
    if (!restoring.has(event.sender)) return null
    restoring.delete(event.sender)
    return done === true ? null : recovery.setAside()
  })
  ipcMain.on(Channels.discardRecovery, (event) => {
    if (!released.has(event.sender) && !restoring.has(event.sender))
      recovery.clear().catch((error: unknown) => console.error(error))
  })

  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
