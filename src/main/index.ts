import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import type { Action, Batch, DesktopApi, GitStatus, Repository, Result, Settings, Snapshot } from '../shared/model.ts'
import { GitHubAuth } from './auth.ts'
import { detectGit, emptyRepo, findCandidates, Git, locationKey, messageOf, redact, resultFor } from './git.ts'
import { runPool } from './queue.ts'
import { Store } from './store.ts'
import { Updates } from './updates.ts'

const page = join(__dirname, 'renderer', 'index.html')
const links = {
  git: 'https://git-scm.com/install/' + (process.platform === 'darwin' ? 'mac' : 'windows'),
  gcm: 'https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/install.md',
  device: 'https://github.com/login/device',
  releases: 'https://github.com/luqmannulhakimm/repozuno-v2/releases',
}

let window: BrowserWindow | null = null
let store: Store
let auth: GitHubAuth
let updates: Updates
let gitStatus: GitStatus = { state: 'checking' }
let batch: Batch | null = null
let gitCheck: Promise<void> | undefined
let legacyFile: string
let activity: Result[] = []
const cache = new Map<number, Repository[]>()

function snapshot(): Snapshot {
  const settings = store.settings
  return {
    version: app.getVersion(), settings, colorScheme: windowColorScheme(),
    git: gitStatus, account: auth.account, update: updates.status,
    workspaces: store.workspaces, repositories: cache.get(settings.workspaceId) ?? [],
    activity, batch, legacyFound: existsSync(legacyFile),
  }
}

function publish() {
  if (window && !window.isDestroyed()) window.webContents.send('snapshot', snapshot())
}

function active() {
  return !!batch && batch.stage !== 'done'
}

function requireIdle() {
  if (active() || gitCheck) throw new Error('Wait for the current Git operation to finish.')
}

function verifiedPath(path: string) {
  const repo = cache.get(store.settings.workspaceId)?.find((item) => item.path === path)
  if (!repo) throw new Error('Repository is not in the selected workspace.')
  return repo
}

function withMetadata(repositories: Repository[], workspaceId: number) {
  const saved = store.metadata(workspaceId)
  return repositories.map((repo) => {
    const meta = saved.get(repo.path)
    return { ...repo, included: !meta?.excluded, lastFetch: meta?.last_fetch ?? '', lastPull: meta?.last_pull ?? '' }
  })
}

async function run(action: Action, path?: string, retryPaths?: string[]) {
  if (active() || gitStatus.state !== 'ready') return
  const settings = store.settings
  const workspace = store.workspaces.find((item) => item.id === settings.workspaceId)
  if (!workspace) return
  if (path) verifiedPath(path)
  const git = new Git(gitStatus.path, auth.credentials)
  const scan = action === 'scan' || (action === 'refresh' && !retryPaths)
  const record = action !== 'scan'
  const task: Batch = {
    workspaceId: workspace.id, action, stage: scan ? 'discovering' : 'running',
    total: 0, running: [], results: [], cancelling: false,
  }
  batch = task
  publish()

  const report = (result: Result, repo?: Repository) => {
    if (record) store.record(workspace.id, result)
    if (repo) {
      const current = cache.get(workspace.id) ?? []
      cache.set(workspace.id, withMetadata(current.map((item) => item.path === repo.path ? repo : item), workspace.id))
    }
    task.results.push(result)
    if (record) activity = [result, ...activity].slice(0, 100)
  }

  try {
    if (scan) {
      const candidates = await findCandidates(workspace.path)
      const scanned = new Map<string, Repository>()
      task.total = candidates.length
      publish()
      await runPool(candidates, settings.concurrency, locationKey, async (candidate) => {
        try {
          const repo = await git.inspect(candidate)
          scanned.set(candidate, repo)
        } catch (error) {
          scanned.set(candidate, { ...emptyRepo(candidate), error: messageOf(error) })
        }
      }, () => task.cancelling)
      if (task.cancelling) return
      const sorted = [...scanned.values()].sort((a, b) => a.name.localeCompare(b.name))
      cache.set(workspace.id, withMetadata(sorted, workspace.id))
      if (action === 'scan') return
    }

    const eligible = (cache.get(workspace.id) ?? []).filter((repo) => {
      if (path) return repo.path === path
      return repo.included && (!retryPaths || retryPaths.includes(repo.path))
    })
    task.total = eligible.length
    task.stage = 'running'
    publish()
    const pending = await runPool(eligible, settings.concurrency, (item) => locationKey(item.commonDir), async (repo) => {
      task.running.push(repo.path)
      publish()
      try {
        if (repo.error) report(resultFor(repo.path, action, 'failed', repo.error))
        else {
          const result = await git.operate(repo, action, () => task.cancelling)
          report(result.result, result.repo)
        }
      } finally {
        task.running = task.running.filter((item) => item !== repo.path)
        publish()
      }
    }, () => task.cancelling)
    for (const item of pending) report(resultFor(item.path, action, 'cancelled', 'Cancelled before starting.'))
  } catch (error) {
    task.error = messageOf(error)
  } finally {
    task.stage = 'done'
    publish()
  }
}

function select(id: number) {
  store.saveSettings({ workspaceId: id })
  activity = store.activity(id)
  batch = null
  publish()
  if (id) void run('scan')
}

function checkGit(chosen?: string) {
  if (gitCheck) return gitCheck
  const current = store.settings.gitPath
  gitStatus = { state: 'checking' }
  publish()
  gitCheck = (async () => {
    try {
      const status = await detectGit(chosen ?? current, app.getPath('userData'))
      if (status.state === 'ready') {
        await auth.initialize(status.path)
        gitStatus = status
        if (chosen && locationKey(status.path) !== locationKey(chosen)) {
          throw new Error('The selected file is not a supported Git executable. Repozuno found Git at ' + status.path + '.')
        }
        if (chosen) store.saveSettings({ gitPath: chosen })
      } else {
        gitStatus = status
      }
    } finally {
      gitCheck = undefined
      publish()
      if (gitStatus.state === 'ready' && !cache.has(store.settings.workspaceId)) void run('scan')
    }
  })()
  return gitCheck
}

function verifySender(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame
  if (event.sender !== window?.webContents || !frame || frame !== event.sender.mainFrame ||
      !frame.url.startsWith('file:') || locationKey(fileURLToPath(frame.url)) !== locationKey(page)) {
    throw new Error('Unexpected application window.')
  }
}

function register() {
  const handlers = {
    snapshot,
    async addWorkspace() {
      requireIdle()
      const { canceled, filePaths } = await dialog.showOpenDialog(window!, {
        title: 'Choose a workspace folder', properties: ['openDirectory'],
      })
      if (canceled) return
      requireIdle()
      const path = await realpath(filePaths[0])
      select(store.addWorkspace(basename(path) || path, path))
    },
    async selectWorkspace(id: number) {
      requireIdle()
      if (!store.workspaces.some((item) => item.id === id)) throw new Error('Workspace was not found.')
      select(id)
    },
    async renameWorkspace(id: number, name: string) {
      if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new Error('Enter a name of up to 100 characters.')
      store.renameWorkspace(id, name.trim())
      publish()
    },
    async removeWorkspace(id: number) {
      requireIdle()
      store.removeWorkspace(id)
      cache.delete(id)
      if (store.settings.workspaceId === id) select(store.workspaces[0]?.id ?? 0)
      else publish()
    },
    async importLegacy() {
      requireIdle()
      const count = store.importLegacy(legacyFile, redact)
      select(store.settings.workspaceId)
      return count
    },
    async setIncluded(path: string, included: boolean) {
      requireIdle()
      if (typeof included !== 'boolean') throw new Error('Invalid inclusion state.')
      verifiedPath(path)
      const id = store.settings.workspaceId
      store.include(id, path, included)
      cache.set(id, withMetadata(cache.get(id) ?? [], id))
      publish()
    },
    async setSettings(settings: Pick<Settings, 'concurrency' | 'theme'>) {
      if (!Number.isInteger(settings.concurrency) || settings.concurrency < 1 || settings.concurrency > 16 ||
          !['system', 'light', 'dark'].includes(settings.theme)) throw new Error('Invalid settings.')
      store.saveSettings({ theme: settings.theme, concurrency: settings.concurrency })
      nativeTheme.themeSource = settings.theme
      publish()
    },
    async checkGit() {
      requireIdle()
      if (auth.account.state === 'connecting') throw new Error('Finish signing in before checking Git.')
      await checkGit()
    },
    async chooseGit() {
      requireIdle()
      if (auth.account.state === 'connecting') throw new Error('Finish signing in before choosing Git.')
      const result = await dialog.showOpenDialog(window!, {
        title: 'Choose the Git executable', properties: ['openFile', 'showHiddenFiles'],
        filters: process.platform === 'win32' ? [{ name: 'Executable', extensions: ['exe'] }] : undefined,
      })
      if (!result.canceled) {
        requireIdle()
        await checkGit(result.filePaths[0])
      }
    },
    async run(action: Action, path?: string) {
      if (!['scan', 'refresh', 'fetch', 'pull'].includes(action)) throw new Error('Unknown Git action.')
      if (typeof path !== 'undefined' && typeof path !== 'string') throw new Error('Invalid repository path.')
      await run(action, path)
    },
    async retry() {
      if (!batch || batch.stage !== 'done' || batch.workspaceId !== store.settings.workspaceId) return
      const paths = batch.results.filter((result) => result.outcome === 'failed').map((result) => result.path)
      if (paths.length) await run(batch.action, undefined, paths)
    },
    async cancel() {
      if (batch && active()) {
        batch.cancelling = true
        publish()
      }
    },
    async signIn(mode: 'browser' | 'device') {
      if (mode !== 'browser' && mode !== 'device') throw new Error('Unknown sign-in method.')
      if (!gitCheck) await auth.signIn(mode)
    },
    async selectGitHubAccount(login: string) {
      requireIdle()
      auth.selectAccount(login)
    },
    async cancelSignIn() { auth.cancel() },
    async signOut() {
      requireIdle()
      await auth.signOut()
    },
    async checkUpdate() { await updates.check() },
    async downloadUpdate() { await updates.download() },
    async installUpdate() {
      requireIdle()
      if (auth.account.state === 'connecting') throw new Error('Finish signing in before restarting.')
      updates.install()
    },
    async openLink(link: keyof typeof links) {
      if (!Object.hasOwn(links, link)) throw new Error('Unknown link.')
      await shell.openExternal(links[link])
    },
    async openRepo(path: string) {
      verifiedPath(path)
      const error = await shell.openPath(path)
      if (error) throw new Error(error)
    },
  } satisfies { [Key in Exclude<keyof DesktopApi, 'onChange' | 'onCloseBlocked'>]: (...args: never[]) => unknown }

  for (const name of Object.keys(handlers) as (keyof typeof handlers)[]) {
    ipcMain.handle(name, async (event, ...args: unknown[]) => {
      verifySender(event)
      try {
        return await (handlers[name] as (...args: unknown[]) => unknown)(...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    })
  }
}

function windowColorScheme() {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

function windowBackground() {
  return windowColorScheme() === 'dark' ? '#101915' : '#f6f8f5'
}

function createWindow() {
  if (window) return
  window = new BrowserWindow({
    width: 1280, height: 840, minWidth: 780, minHeight: 560,
    backgroundColor: windowBackground(), show: false, autoHideMenuBar: true,
    icon: join(app.getAppPath(), 'build', 'logo.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  window.on('close', (event) => {
    if (active()) {
      event.preventDefault()
      window?.webContents.send('close-blocked')
    }
  })
  window.on('closed', () => { window = null })
  window.once('ready-to-show', () => window?.show())
  void window.loadFile(page)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!window && app.isReady()) createWindow()
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.whenReady().then(() => {
    const data = app.getPath('userData')
    mkdirSync(data, { recursive: true })
    const local = process.env.LOCALAPPDATA ?? app.getPath('appData')
    legacyFile = join(local, 'Repozuno', 'Repozuno', 'repozuno.db')
    store = new Store(join(data, 'workspace-v2.sqlite'))
    nativeTheme.themeSource = store.settings.theme
    nativeTheme.on('updated', () => {
      window?.setBackgroundColor(windowBackground())
      publish()
    })
    activity = store.activity(store.settings.workspaceId)
    // Register services before emitting snapshots.
    auth = new GitHubAuth(data, app.isPackaged ? process.resourcesPath : join(app.getAppPath(), '.vendor'), publish, {
      read: () => store.settings.githubLogin,
      write: (githubLogin) => store.saveSettings({ githubLogin }),
    })
    const metadata = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'))
    updates = new Updates(app.isPackaged && metadata.repozunoSignedUpdates === true, publish)
    register()
    createWindow()
    void checkGit().catch((error) => {
      gitStatus = { state: 'missing', message: messageOf(error) }
      publish()
    })
    setTimeout(() => void updates.check(), 4500).unref()
    app.on('activate', createWindow)
  }).catch((error) => {
    dialog.showErrorBox('Repozuno could not start', messageOf(error))
    app.quit()
  })
  app.on('before-quit', () => auth?.cancel())
  app.on('will-quit', () => store?.close())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
