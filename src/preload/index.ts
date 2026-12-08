import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '../shared/model.ts'

const invoke = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(name, ...args)

const api: DesktopApi = {
  snapshot: invoke('snapshot'),
  onChange(listener) {
    const send = (_event: Electron.IpcRendererEvent, snapshot: Awaited<ReturnType<DesktopApi['snapshot']>>) => listener(snapshot)
    ipcRenderer.on('snapshot', send)
    return () => ipcRenderer.removeListener('snapshot', send)
  },
  onCloseBlocked(listener) {
    const notify = () => listener()
    ipcRenderer.on('close-blocked', notify)
    return () => ipcRenderer.removeListener('close-blocked', notify)
  },
  addWorkspace: invoke('addWorkspace'), selectWorkspace: invoke('selectWorkspace'),
  renameWorkspace: invoke('renameWorkspace'), removeWorkspace: invoke('removeWorkspace'),
  importLegacy: invoke('importLegacy'), setIncluded: invoke('setIncluded'), setSettings: invoke('setSettings'),
  checkGit: invoke('checkGit'), chooseGit: invoke('chooseGit'),
  run: invoke('run'), retry: invoke('retry'), cancel: invoke('cancel'),
  signIn: invoke('signIn'), cancelSignIn: invoke('cancelSignIn'), signOut: invoke('signOut'),
  selectGitHubAccount: invoke('selectGitHubAccount'),
  checkUpdate: invoke('checkUpdate'), downloadUpdate: invoke('downloadUpdate'), installUpdate: invoke('installUpdate'),
  openLink: invoke('openLink'), openRepo: invoke('openRepo'),
}

contextBridge.exposeInMainWorld('repozuno', api)
