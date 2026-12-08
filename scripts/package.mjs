import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

const mode = process.argv[2]
if (mode !== 'preview' && mode !== 'release') throw new Error('Choose preview or release.')
const mac = process.platform === 'darwin'
if (!mac && process.platform !== 'win32') throw new Error('Package Repozuno on Windows or macOS.')
const winArch = process.arch
if (!mac && winArch !== 'x64') throw new Error('The Windows installer is built on x64.')
const signed = mode === 'release'
if (signed) {
  const required = mac ? ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'] :
    ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']
  const missing = required.filter((name) => !process.env[name])
  if (missing.length) throw new Error('Release signing is missing ' + missing.join(', '))
}

const version = '3.0.2'
const sources = {
  'win-x64': ['zip', '9d2bef6e42a37654ea7ef33172bbcf1b6a1df6191fcf6a57dfbf39e1cbc27a0f'],
  'osx-arm64': ['tar.gz', '2031e8f81683ff0bd835a762e6cfd0831e9d28cdd5a55b10135c73e9498750cc'],
  'osx-x64': ['tar.gz', 'a59672ed02fd5e785a4ff89a70890955a958015867995c1079023d3fbc6643b1'],
}

async function installHelper(platform) {
  const [extension, hash] = sources[platform]
  const file = 'gcm-' + platform + '-' + version + '.' + extension
  const root = resolve('.vendor')
  const target = join(root, 'gcm', platform)
  const archive = join(root, file)
  mkdirSync(target, { recursive: true })
  if (!existsSync(archive)) {
    const url = 'https://github.com/git-ecosystem/git-credential-manager/releases/download/v' + version + '/' + file
    const response = await fetch(url, { signal: AbortSignal.timeout(150_000) })
    if (!response.ok) throw new Error('Could not download ' + file + ' (HTTP ' + response.status + ').')
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
  }
  if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== hash) {
    unlinkSync(archive)
    throw new Error('Git Credential Manager checksum validation failed for ' + file + '.')
  }
  execFileSync('tar', ['-xf', archive, '-C', target], { stdio: 'inherit' })
  const executable = join(target, mac ? 'git-credential-manager' : 'git-credential-manager.exe')
  if (!existsSync(executable)) throw new Error('Git Credential Manager executable was not found in ' + file + '.')
}

await Promise.all((mac ? ['osx-arm64', 'osx-x64'] : ['win-x64']).map(installHelper))
execFileSync(process.execPath, [
  'node_modules/electron-builder/cli.js', '--config', 'electron-builder.config.cjs',
  mac ? '--mac' : '--win', '--publish', 'never',
], {
  stdio: 'inherit',
  env: {
    ...process.env,
    REPOZUNO_RELEASE: signed ? '1' : '0',
    ...(signed ? {} : { CSC_IDENTITY_AUTO_DISCOVERY: 'false' }),
  },
})
