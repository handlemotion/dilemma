import {
  app,
  autoUpdater,
  dialog,
  net,
  Notification,
  shell,
  type MenuItemConstructorOptions,
} from 'electron'
import { execFile } from 'node:child_process'
import { access, constants, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  compareVersions,
  newestRelease,
  readFeed,
  releaseFeedUrl,
  releasePage,
  RELEASES_API,
  type UpdateArch,
} from './update-feed.ts'

const FIRST_CHECK_MS = 30_000
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
const FEED_TIMEOUT_MS = 20_000

type State =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'downloading'; version: string }
  | { kind: 'ready'; version: string }
  /** Newer, but this copy can't replace itself: the user downloads it. */
  | { kind: 'available'; version: string }

export interface UpdaterHooks {
  /** The menu shows the update state: build it again. */
  changed(): void
  /**
   * Close every window as the user closing it would, saving or discarding unsaved work, and
   * remember what to open again. Resolves false when the user cancels.
   */
  prepareRestart(): Promise<boolean>
  /** The restart didn't happen after the windows closed: bring a window back. */
  restartFailed(): void
}

/**
 * Keeps Dilemma current from GitHub Releases. On macOS a Developer ID signed copy in Applications
 * downloads updates in the background with Squirrel.Mac, which checks that the new app carries the
 * same signature, and installs them when Dilemma quits or when the user restarts to update. A copy
 * that can't replace itself says where to download the new version.
 */
export class Updater {
  #state: State = { kind: 'idle' }
  /** The user asked, so they hear how it ends, including errors. */
  #asked = false
  #restarting = false
  #notification: Notification | null = null
  readonly #notedFile: string

  constructor(private readonly hooks: UpdaterHooks) {
    this.#notedFile = path.join(app.getPath('userData'), 'update-notice.json')
    if (process.platform !== 'darwin') return
    autoUpdater.on('update-downloaded', () => {
      if (this.#state.kind !== 'downloading') return
      const { version } = this.#state
      this.#set({ kind: 'ready', version })
      if (this.#asked) void this.#offerRestart(version)
      else
        this.#notify(
          version,
          `Dilemma ${version} is ready`,
          'It installs when you quit Dilemma. Click to restart now.',
          () => void this.restart(),
        )
      this.#asked = false
    })
    autoUpdater.on('update-not-available', () => {
      if (this.#state.kind === 'downloading') this.#set({ kind: 'idle' })
      this.#asked = false
    })
    autoUpdater.on('error', (error) => {
      console.error(error)
      // Squirrel.Mac can fail after quitAndInstall returns, with every window already closed.
      if (this.#restarting) {
        this.#restarting = false
        this.#set({ kind: 'idle' })
        this.hooks.restartFailed()
        void this.#tell('error', "Couldn't restart to update.", error.message)
        this.#asked = false
        return
      }
      if (this.#state.kind === 'downloading') this.#set({ kind: 'idle' })
      if (this.#asked) void this.#tell('error', "Couldn't download the update.", error.message)
      this.#asked = false
    })
  }

  /** True while the windows close to restart into a new version. */
  get restarting(): boolean {
    return this.#restarting
  }

  /** Check soon after launch, then every few hours. Only the installed app checks on its own. */
  start(): void {
    if (!app.isPackaged) return
    setTimeout(() => void this.check(false), FIRST_CHECK_MS)
    setInterval(() => void this.check(false), CHECK_EVERY_MS)
  }

  menuItem(): MenuItemConstructorOptions {
    const state = this.#state
    switch (state.kind) {
      case 'checking':
        return { label: 'Checking for Updates…', enabled: false }
      case 'downloading':
        return { label: 'Downloading Update…', enabled: false }
      case 'ready':
        return { label: 'Restart to Update…', click: () => void this.restart() }
      case 'available':
        return {
          label: `Download Dilemma ${state.version}…`,
          click: () => void shell.openExternal(releasePage(state.version)),
        }
      default:
        return { label: 'Check for Updates…', click: () => void this.check(true) }
    }
  }

  /** Look for a newer release. `asked`: the user chose Check for Updates, so answer either way. */
  async check(asked: boolean): Promise<void> {
    const before = this.#state
    if (before.kind === 'ready') {
      if (asked) await this.#offerRestart(before.version)
      return
    }
    if (before.kind === 'checking' || before.kind === 'downloading') return
    this.#set({ kind: 'checking' })

    let version: string
    let feedUrl: string
    try {
      const latest = await this.#latest()
      if (!latest || compareVersions(latest.version, app.getVersion()) <= 0) {
        this.#set({ kind: 'idle' })
        if (asked) await this.#tell('info', 'Dilemma is up to date.', `Version ${app.getVersion()}`)
        return
      }
      ;({ version, feedUrl } = latest)
    } catch (error) {
      console.error(error)
      this.#set(before)
      if (asked)
        await this.#tell(
          'error',
          "Couldn't check for updates.",
          error instanceof Error ? error.message : String(error),
        )
      return
    }

    const blocked = await this.#cannotInstall()
    if (blocked) {
      this.#set({ kind: 'available', version })
      if (asked) await this.#offerDownload(version, blocked)
      else
        this.#notify(
          version,
          `Dilemma ${version} is available`,
          'Click to download it from GitHub.',
          () => void shell.openExternal(releasePage(version)),
        )
      return
    }

    this.#asked = asked
    this.#set({ kind: 'downloading', version })
    try {
      autoUpdater.setFeedURL({ url: feedUrl, serverType: 'json' })
      autoUpdater.checkForUpdates()
    } catch (error) {
      console.error(error)
      this.#set({ kind: 'idle' })
      this.#asked = false
      if (asked) await this.#tell('error', "Couldn't download the update.", String(error))
      return
    }
    if (asked)
      void this.#tell(
        'info',
        `Downloading Dilemma ${version}.`,
        'It installs when you quit Dilemma. Dilemma asks to restart once it has downloaded.',
      )
  }

  /** Close the windows, asking to save as quitting does, then install and open the new version. */
  async restart(): Promise<void> {
    if (this.#state.kind !== 'ready' || this.#restarting) return
    this.#restarting = true
    let closed = false
    try {
      closed = await this.hooks.prepareRestart()
      if (!closed) {
        this.#restarting = false
        return
      }
      // With every window closed, Squirrel.Mac's helper waits for this process to end, swaps
      // the app in place and opens it once, from the same path, so the Dock keeps one icon.
      autoUpdater.quitAndInstall()
    } catch (error) {
      console.error(error)
      this.#restarting = false
      this.#set({ kind: 'idle' })
      if (closed) this.hooks.restartFailed()
      await this.#tell(
        'error',
        "Couldn't restart to update.",
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  #set(state: State): void {
    this.#state = state
    this.hooks.changed()
  }

  #arch(): UpdateArch {
    return process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64'
  }

  /** The newest release, or null when it has no feed for this Mac. */
  async #latest() {
    const arch = this.#arch()
    // (a development build may read a stand-in feed; it never installs what it finds)
    const stand = app.isPackaged ? undefined : process.env['DILEMMA_UPDATE_FEED']
    if (stand) return readFeed(await fetchJson(stand, 'the update feed'), arch)
    const version = newestRelease(await fetchJson(RELEASES_API, 'the list of releases'), arch)
    if (!version || compareVersions(version, app.getVersion()) <= 0) return null
    const update = readFeed(await fetchJson(releaseFeedUrl(version, arch), 'the update feed'), arch)
    if (update.version !== version)
      throw new Error(`The update feed for ${version} names another release.`)
    return update
  }

  /** Why this copy can't replace itself, or null when it can. */
  async #cannotInstall(): Promise<string | null> {
    if (process.platform !== 'darwin')
      return 'Dilemma installs its own updates on macOS. On this system, download the new version.'
    if (!app.isPackaged) return 'A development build never replaces itself.'
    const bundle = path.resolve(app.getPath('exe'), '..', '..', '..')
    if (bundle.includes('/AppTranslocation/') || !app.isInApplicationsFolder())
      return 'Dilemma updates itself once it is in the Applications folder.'
    try {
      await access(bundle, constants.W_OK)
      await access(path.dirname(bundle), constants.W_OK)
    } catch {
      return "This account can't replace Dilemma in the Applications folder."
    }
    if (!(await developerSigned(bundle)))
      return "This copy isn't signed with a Developer ID, so macOS won't let it replace itself."
    return null
  }

  async #offerRestart(version: string): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: `Dilemma ${version} is ready to install.`,
      detail: 'Restart now, or it installs when you quit Dilemma.',
      buttons: ['Restart', 'Later'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) await this.restart()
  }

  async #offerDownload(version: string, why: string): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: `Dilemma ${version} is available.`,
      detail: `You have ${app.getVersion()}. ${why}`,
      buttons: ['Download', 'Later'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) await shell.openExternal(releasePage(version))
  }

  async #tell(type: 'info' | 'error', message: string, detail: string): Promise<void> {
    await dialog.showMessageBox({ type, message, detail, buttons: ['OK'] })
  }

  /** A notification, once per version, so a background check never asks twice. */
  #notify(version: string, title: string, body: string, click: () => void): void {
    const key = `${this.#state.kind}:${version}`
    void (async () => {
      const noted = await readFile(this.#notedFile, 'utf8')
        .then((text) => (JSON.parse(text) as { version?: unknown }).version)
        .catch(() => null)
      if (noted === key || !Notification.isSupported()) return
      await writeFile(this.#notedFile, JSON.stringify({ version: key })).catch((error: unknown) =>
        console.error(error),
      )
      // (kept, so it still answers a click after the check that showed it ends)
      this.#notification = new Notification({ title, body })
      this.#notification.on('click', click)
      this.#notification.show()
    })()
  }
}

/** GitHub's JSON at `url`. `what` names it in errors. */
async function fetchJson(url: string, what: string): Promise<unknown> {
  const response = await net.fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${what}.`)
  return response.json()
}

/** Whether the app at `bundle` carries a Developer ID signature, not an ad hoc one. */
function developerSigned(bundle: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/codesign',
      ['--display', '--verbose=2', bundle],
      { timeout: 10_000 },
      (error, stdout, stderr) => {
        const info = `${stdout}\n${stderr}`
        resolve(
          !error &&
            !/^Signature=adhoc$/m.test(info) &&
            /^Authority=Developer ID Application: /m.test(info) &&
            /^TeamIdentifier=(?!not set$)\S+$/m.test(info),
        )
      },
    )
  })
}
