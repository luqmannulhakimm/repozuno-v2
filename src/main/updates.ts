import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { autoUpdater } from 'electron-updater'
import type { Update } from '../shared/model.ts'
import { messageOf } from './git.ts'

export class Updates {
  status: Update = { state: 'idle' }

  constructor(packaged: boolean, private readonly changed: () => void) {
    if (!packaged || !existsSync(join(process.resourcesPath, 'app-update.yml'))) {
      this.status = { state: 'manual', message: 'Download the latest available installer from GitHub Releases.' }
      return
    }
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowPrerelease = false
    autoUpdater.allowDowngrade = false
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }))
    autoUpdater.on('update-not-available', () => this.set({ state: 'current' }))
    autoUpdater.on('update-available', (info) => this.set({
      state: 'available', version: info.version,
      notes: typeof info.releaseNotes === 'string' ? info.releaseNotes
        .replace(/<[^>]*>/g, '').slice(0, 2000) : undefined,
    }))
    autoUpdater.on('download-progress', (event) => this.set({
      ...this.status, state: 'downloading', percent: Math.round(event.percent),
    }))
    autoUpdater.on('update-downloaded', (info) => this.set({ state: 'ready', version: info.version }))
    autoUpdater.on('error', (error) => this.failed(error))
  }

  private set(status: Update) {
    this.status = status
    this.changed()
  }

  private failed(error: unknown) {
    this.set({ state: 'error', message: messageOf(error) })
  }

  async check() {
    if (['manual', 'checking', 'downloading', 'ready'].includes(this.status.state)) return
    try {
      await autoUpdater.checkForUpdates()
    } catch (error) {
      this.failed(error)
    }
  }

  async download() {
    if (this.status.state !== 'available') return
    this.set({ ...this.status, state: 'downloading', percent: 0 })
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      this.failed(error)
    }
  }

  install() {
    if (this.status.state === 'ready') autoUpdater.quitAndInstall()
  }
}
