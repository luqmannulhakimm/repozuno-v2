import { execFile } from 'node:child_process'
import { access, readdir, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path'
import type { Action, GitStatus, Repository, Result } from '../shared/model.ts'

const diagnosticLimit = 16_000
const ignored = new Set(['.git', 'node_modules', 'vendor', '.venv', 'venv', 'build', 'dist', '__pycache__'])
const gitLocationVars = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS',
  'GIT_TRACE', 'GIT_TRACE_CURL', 'GIT_CURL_VERBOSE', 'GCM_TRACE', 'GCM_TRACE_SECRETS',
]

export function redact(value: string): string {
  return value
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[redacted]')
    .replace(/([?&](?:access_token|token|password|key)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(Authorization:\s+(?:Basic|Bearer)\s+)\S+/gi, '$1[redacted]')
}

export function messageOf(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error)).slice(0, diagnosticLimit)
}

export class CommandError extends Error {
  constructor(message: string, public readonly output: string, public readonly code?: string | number) {
    super(message)
  }
}

export function command(
  file: string,
  args: string[],
  cwd: string,
  options: { env?: NodeJS.ProcessEnv; timeout?: number; signal?: AbortSignal; includeStderr?: boolean } = {},
): Promise<string> {
  return new Promise((fulfill, reject) => {
    execFile(file, args, {
      cwd, windowsHide: true, timeout: options.timeout ?? 120_000,
      env: options.env, signal: options.signal, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (!error) {
        fulfill(options.includeStderr ? [stdout, stderr].filter(Boolean).join('\n') : stdout)
        return
      }
      const output = redact([stderr, stdout].filter(Boolean).join('\n')).slice(-diagnosticLimit)
      const summary = error.killed ? 'Git command timed out.' :
        output.trim().split(/\r?\n/).find((line) => line.trim()) || error.code || 'Command failed.'
      reject(new CommandError(String(summary), output, error.code ?? undefined))
    })
  })
}

function gitEnvironment() {
  const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: '0' }
  for (const key of gitLocationVars) delete (env as NodeJS.ProcessEnv)[key]
  return env
}

export function locationKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

export async function detectGit(preferred: string, cwd: string): Promise<GitStatus> {
  const windows = process.platform === 'win32'
  const mac = process.platform === 'darwin'
  const exe = windows ? 'git.exe' : 'git'
  const candidates = new Set<string>()
  if (isAbsolute(preferred)) candidates.add(preferred)
  for (const folder of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    const path = folder.replace(/^"|"$/g, '')
    if (isAbsolute(path)) candidates.add(join(path, exe))
  }
  if (windows) {
    for (const folder of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (folder) candidates.add(join(folder, folder === process.env.LOCALAPPDATA ? 'Programs' : '', 'Git', 'cmd', exe))
    }
  }
  if (mac) {
    for (const path of ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git']) candidates.add(path)
  }
  let oldVersion = ''
  for (const candidate of candidates) {
    try {
      if (mac && candidate === '/usr/bin/git') {
        // The Apple stub would open an install dialog just by running --version.
        await command('/usr/bin/xcode-select', ['-p'], cwd, { timeout: 3_000 })
      }
      if (!(await stat(candidate)).isFile()) continue
      const output = await command(candidate, ['--version'], cwd, { timeout: 4_000, env: gitEnvironment() })
      const match = /^git version (\d+)\.(\d+)\S*/.exec(output.trim())
      if (!match) continue
      if (+match[1] > 2 || (+match[1] === 2 && +match[2] >= 31)) {
        return { state: 'ready', path: candidate, version: match[0].slice('git version '.length) }
      }
      oldVersion = match[0]
    } catch {
      // Search the remaining install locations.
    }
  }
  return {
    state: 'missing',
    message: oldVersion ? 'Update Git to version 2.31 or newer, then check again.' :
      mac ? 'Install Git for macOS or Apple Command Line Tools, then check again.' :
        'Install Git for Windows, then check again or choose the location of git.exe.',
  }
}

async function present(path: string) {
  try {
    await access(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function findCandidates(root: string): Promise<string[]> {
  const folder = await realpath(root)
  const children = (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !ignored.has(entry.name.toLowerCase()))
    .map((entry) => join(folder, entry.name))
  const candidates = [folder, ...children]
  const markers = await Promise.all(candidates.map(async (path) => {
    try {
      return await present(join(path, '.git'))
    } catch {
      return true
    }
  }))
  return candidates.filter((_, index) => markers[index])
}

export function emptyRepo(path: string): Repository {
  return {
    path, name: basename(path), commonDir: path, branch: '', upstream: '', remote: '',
    ahead: 0, behind: 0, dirty: false, detached: false, unborn: false, inProgress: false,
    included: true, lastFetch: '', lastPull: '',
  }
}

export function resultFor(path: string, action: Action, outcome: Result['outcome'], message: string): Result {
  return { path, action, outcome, message, output: '', at: new Date().toISOString(), fetched: false, pulled: false }
}

interface GitCredentials {
  helper: string
  login: string
}

export const credentialScope = 'repozuno-v2'

export class Git {
  constructor(private readonly executable: string, private readonly credentials?: GitCredentials) {}

  private run(cwd: string, args: string[], options: { network?: boolean; github?: boolean; customSsh?: boolean } = {}) {
    const env: NodeJS.ProcessEnv = { ...gitEnvironment(), GIT_OPTIONAL_LOCKS: '0' }
    const config = ['-c', 'color.ui=false']
    if (options.network) {
      if (!options.customSsh && !env.GIT_SSH && !env.GIT_SSH_COMMAND) {
        env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes'
      }
      if (this.credentials && options.github) {
        const helper = this.credentials.helper.replaceAll('\\', '/').replaceAll("'", "'\\''")
        config.push('-c', 'credential.https://github.com.helper=',
          '-c', "credential.https://github.com.helper=!'" + helper + "'",
          '-c', 'credential.https://github.com.username=' + this.credentials.login)
        env.GCM_NAMESPACE = credentialScope
        env.GCM_CREDENTIAL_STORE = process.platform === 'darwin' ? 'keychain' : 'wincredman'
      }
    }
    return command(this.executable, [...config, ...args], cwd, { env, timeout: options.network ? 120_000 : 25_000 })
  }

  private async optional(path: string, args: string[]) {
    try {
      return (await this.run(path, args)).trim()
    } catch (error) {
      if (error instanceof CommandError && (error.code === 1 || error.code === 128)) return ''
      throw error
    }
  }

  async inspect(path: string): Promise<Repository> {
    const top = (await this.run(path, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
    if (locationKey(await realpath(top)) !== locationKey(await realpath(path))) {
      throw new Error('This folder is not the root of a Git working tree.')
    }
    const [status, commonDir, gitDir] = await Promise.all([
      this.run(path, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal']),
      this.run(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
      this.run(path, ['rev-parse', '--absolute-git-dir']),
    ])
    const repo = emptyRepo(path)
    const common = resolve(path, commonDir.replace(/\r?\n$/, ''))
    repo.commonDir = await realpath(common)
    const markerRoot = gitDir.replace(/\r?\n$/, '')
    const markers = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START']
    repo.inProgress = (await Promise.all(markers.map((marker) => present(join(markerRoot, marker))))).some(Boolean)
    for (const entry of status.split('\0')) {
      if (entry.startsWith('# branch.head ')) repo.branch = entry.slice(14)
      else if (entry.startsWith('# branch.upstream ')) repo.upstream = entry.slice(18)
      else if (entry.startsWith('# branch.oid ')) repo.unborn = entry.slice(13) === '(initial)'
      else if (entry.startsWith('# branch.ab ')) {
        const [ahead, behind] = entry.slice(12).split(' ')
        repo.ahead = Math.abs(Number(ahead))
        repo.behind = Math.abs(Number(behind))
      } else if (entry && !entry.startsWith('# ')) repo.dirty = true
    }
    repo.detached = repo.branch === '(detached)'
    if (!repo.detached && repo.branch) {
      repo.remote = await this.optional(path, ['config', '--get', 'branch.' + repo.branch + '.remote'])
    }
    return repo
  }

  private blocker(repo: Repository) {
    if (repo.detached) return 'Detached HEAD. Select a branch first.'
    if (repo.unborn) return 'The branch has no commits.'
    if (repo.inProgress) return 'A Git operation is already in progress.'
    if (repo.dirty) return 'Local changes. Commit or stash them first.'
    if (!repo.upstream) return 'No upstream is configured.'
    return ''
  }

  async operate(repo: Repository, action: Action, cancelled: () => boolean): Promise<{ result: Result; repo?: Repository }> {
    const path = repo.path
    let latest: Repository | undefined
    let fetched = false
    let pulled = false
    const finish = (outcome: Result['outcome'], message: string, output = '') => ({
      result: { ...resultFor(path, action, outcome, message), fetched, pulled, output },
      repo: latest,
    })
    try {
      if (cancelled()) return finish('cancelled', 'Cancelled before starting.')
      latest = await this.inspect(path)
      if (latest.commonDir !== repo.commonDir) return finish('skipped', 'Repository moved. Refresh the workspace before retrying.')
      const before = latest
      if (action === 'scan') return finish('success', 'Local status refreshed.')
      if (action === 'pull') {
        const reason = this.blocker(before)
        if (reason) return finish('skipped', reason)
      }
      const remotes = (await this.run(path, ['remote'])).trim()
      if (!remotes && before.remote !== '.') return finish('skipped', 'No remote is configured.')
      const names = remotes.split(/\r?\n/)
      const remote = before.remote || (names.length === 1 ? names[0] : 'origin')
      const url = remote && remote !== '.' && this.credentials ?
        await this.optional(path, ['remote', 'get-url', '--', remote]) : ''
      const customSsh = Boolean(await this.optional(path, ['config', '--get', 'core.sshCommand']))
      if (cancelled()) return finish('cancelled', 'Cancelled before contacting the remote.')
      await this.run(path, ['-c', 'fetch.all=false', 'fetch', '--no-recurse-submodules', '--no-prune', '--no-prune-tags'], {
        network: true, github: /^https:\/\/github\.com(?::443)?\//i.test(url), customSsh,
      })
      fetched = true
      latest = await this.inspect(path)
      if (action !== 'pull') return finish('success', 'Remote status refreshed.')
      if (cancelled()) return finish('cancelled', 'Fetched. Pull cancelled.')
      const reason = this.blocker(latest)
      if (reason) return finish('skipped', reason)
      if (latest.branch !== before.branch || latest.upstream !== before.upstream || latest.commonDir !== before.commonDir) {
        return finish('skipped', 'Branch, upstream or repository changed during fetch.')
      }
      const commit = await this.optional(path, ['rev-parse', '--verify', '@{upstream}^{commit}'])
      if (!/^[a-f\d]{40,64}$/.test(commit)) return finish('skipped', 'The upstream branch is unavailable.')
      if (latest.ahead && latest.behind) return finish('skipped', 'Branches have diverged. Resolve the divergence in Git.')
      if (!latest.behind) return finish('unchanged', latest.ahead ? 'Local branch is ahead.' : 'Already up to date.')
      const checked = await this.inspect(path)
      latest = checked
      if (checked.branch !== before.branch || checked.upstream !== before.upstream ||
          checked.commonDir !== before.commonDir || this.blocker(checked)) {
        return finish('skipped', 'The working tree changed during fetch.')
      }
      if (cancelled()) return finish('cancelled', 'Fetched. Pull cancelled.')
      await this.run(path, ['-c', 'submodule.recurse=false', 'merge', '--ff-only', '--no-autostash', commit])
      pulled = true
      latest = await this.inspect(path)
      return finish('success', 'Updated by fast-forward.')
    } catch (error) {
      const output = error instanceof CommandError ? error.output : messageOf(error)
      const auth = /authentication|could not read username|permission denied|repository not found|terminal prompts disabled/i
        .test(output)
      const message = auth ? 'Remote access failed. Check GitHub sign-in, repository access or SSH credentials.' : messageOf(error)
      return finish('failed', message, output)
    }
  }
}
