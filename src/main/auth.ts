import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import type { Account } from '../shared/model.ts'
import { command, credentialScope, messageOf, redact } from './git.ts'

export class GitHubAuth {
  account: Account = { state: 'signed-out' }
  private helper = ''
  private gitDirectory = ''
  private pending?: AbortController

  constructor(private readonly cwd: string, private readonly resources: string, private readonly changed: () => void) {}

  get credentials() {
    return this.account.state === 'signed-in' && this.account.login
      ? { helper: this.helper, login: this.account.login }
      : undefined
  }

  private env(interactive: boolean) {
    return {
      ...process.env,
      PATH: this.gitDirectory + delimiter + (process.env.PATH ?? process.env.Path ?? ''),
      GCM_NAMESPACE: credentialScope,
      GCM_CREDENTIAL_STORE: process.platform === 'darwin' ? 'keychain' : 'wincredman',
      GCM_INTERACTIVE: interactive ? '1' : '0',
      GCM_TRACE: '0',
      GCM_TRACE_SECRETS: '0',
      GCM_GITHUB_AUTHMODES: 'browser,device',
    }
  }

  private set(account: Account) {
    this.account = account
    this.changed()
  }

  async initialize(git: string) {
    this.gitDirectory = dirname(git)
    const os = process.platform === 'darwin' ? 'osx' : 'win'
    const exe = process.platform === 'win32' ? 'git-credential-manager.exe' : 'git-credential-manager'
    const bundled = join(this.resources, 'gcm', os + '-' + process.arch, exe)
    this.helper = existsSync(bundled) ? bundled : ''
    if (!this.helper) {
      try {
        const path = (await command(git, ['--exec-path'], this.cwd, { timeout: 4_000 })).trim()
        const candidates = [join(path, exe), join(path, '..', '..', 'bin', exe), join(this.gitDirectory, exe),
          '/usr/local/share/gcm-core/' + exe, '/usr/local/bin/' + exe, '/opt/homebrew/bin/' + exe]
        this.helper = candidates.find((candidate) => existsSync(candidate)) ?? ''
      } catch {
        this.helper = ''
      }
    }
    if (!this.helper) {
      this.set({ state: 'unavailable', message: 'Install Git Credential Manager to sign in.' })
      return
    }
    try {
      const [login] = await this.list()
      this.set(login ? { state: 'signed-in', login } : { state: 'signed-out' })
    } catch (error) {
      this.set({ state: 'unavailable', message: messageOf(error) })
    }
  }

  private async list() {
    const output = await command(this.helper, ['github', 'list', '--no-ui'], this.cwd,
      { env: this.env(false), timeout: 10_000 })
    return output.split(/\r?\n/).map((line) => line.trim()).filter((line) =>
      /^[A-Za-z\d_](?:[A-Za-z\d_-]{0,99})$/.test(line))
  }

  async signIn(mode: 'browser' | 'device') {
    if (!this.helper || this.pending || this.account.state === 'signed-in') return
    const pending = new AbortController()
    this.pending = pending
    this.set({ state: 'connecting' })
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(this.helper, ['github', 'login', '--' + mode, '--no-ui'], {
          cwd: this.cwd, env: this.env(true), windowsHide: true, signal: pending.signal,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        const buffer = (chunk: Buffer) => {
          output = (output + chunk.toString('utf8')).slice(-4000)
          const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(output)?.[1]
          if (mode === 'device' && code && code !== this.account.deviceCode) {
            this.set({ state: 'connecting', deviceCode: code })
          }
        }
        child.stdout.on('data', buffer)
        child.stderr.on('data', buffer)
        const timeout = setTimeout(() => pending.abort(), 15 * 60 * 1000)
        child.once('error', reject)
        child.once('close', (code) => {
          clearTimeout(timeout)
          if (code === 0) resolve()
          else reject(new Error(redact(output).trim().slice(-700) || 'Sign-in was interrupted.'))
        })
      })
      const [login] = await this.list()
      if (!login) throw new Error('GitHub sign-in could not be confirmed. Try again.')
      this.set({ state: 'signed-in', login })
    } catch (error) {
      this.set(pending.signal.aborted ? { state: 'signed-out' } : {
        state: 'signed-out', message: messageOf(error),
      })
    } finally {
      this.pending = undefined
    }
  }

  cancel() {
    this.pending?.abort()
  }

  async signOut() {
    const login = this.account.login
    if (!login) return
    await command(this.helper, ['github', 'logout', login, '--no-ui'], this.cwd,
      { env: this.env(false), timeout: 10_000 })
    this.set({ state: 'signed-out' })
  }
}
