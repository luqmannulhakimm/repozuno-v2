export type Action = 'scan' | 'refresh' | 'fetch' | 'pull'
export type Outcome = 'success' | 'unchanged' | 'skipped' | 'failed' | 'cancelled'
export type Theme = 'system' | 'light' | 'dark'

export interface Workspace {
  id: number
  name: string
  path: string
}

export interface Repository {
  path: string
  name: string
  commonDir: string
  branch: string
  upstream: string
  remote: string
  ahead: number
  behind: number
  dirty: boolean
  detached: boolean
  unborn: boolean
  inProgress: boolean
  included: boolean
  lastFetch: string
  lastPull: string
  error?: string
}

export interface Result {
  path: string
  action: Action
  outcome: Outcome
  message: string
  output: string
  at: string
  fetched: boolean
  pulled: boolean
}

export interface Batch {
  workspaceId: number
  action: Action
  total: number
  running: string[]
  results: Result[]
  stage: 'discovering' | 'running' | 'done'
  cancelling: boolean
  error?: string
}

export interface Settings {
  concurrency: number
  theme: Theme
  gitPath: string
  workspaceId: number
  githubLogin?: string | null
}

export type GitStatus =
  | { state: 'checking' }
  | { state: 'missing'; message: string }
  | { state: 'ready'; path: string; version: string }

export interface Account {
  state: 'signed-out' | 'connecting' | 'signed-in' | 'select-account' | 'unavailable'
  login?: string
  accounts?: string[]
  deviceCode?: string
  message?: string
}

export interface Update {
  state: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'manual'
  version?: string
  percent?: number
  message?: string
  notes?: string
}

export interface Snapshot {
  version: string
  git: GitStatus
  account: Account
  update: Update
  settings: Settings
  colorScheme: Exclude<Theme, 'system'>
  workspaces: Workspace[]
  repositories: Repository[]
  batch: Batch | null
  activity: Result[]
  legacyFound: boolean
}

export interface DesktopApi {
  snapshot(): Promise<Snapshot>
  onChange(listener: (snapshot: Snapshot) => void): () => void
  onCloseBlocked(listener: () => void): () => void
  addWorkspace(): Promise<void>
  selectWorkspace(id: number): Promise<void>
  renameWorkspace(id: number, name: string): Promise<void>
  removeWorkspace(id: number): Promise<void>
  importLegacy(): Promise<number>
  setIncluded(path: string, included: boolean): Promise<void>
  setSettings(settings: Pick<Settings, 'concurrency' | 'theme'>): Promise<void>
  checkGit(): Promise<void>
  chooseGit(): Promise<void>
  run(action: Action, path?: string): Promise<void>
  retry(): Promise<void>
  cancel(): Promise<void>
  signIn(mode: 'browser' | 'device'): Promise<void>
  selectGitHubAccount(login: string): Promise<void>
  cancelSignIn(): Promise<void>
  signOut(): Promise<void>
  checkUpdate(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  openLink(link: 'git' | 'gcm' | 'device' | 'releases'): Promise<void>
  openRepo(path: string): Promise<void>
}

export const defaultSettings: Settings = {
  concurrency: 5,
  theme: 'system',
  gitPath: '',
  workspaceId: 0,
}
