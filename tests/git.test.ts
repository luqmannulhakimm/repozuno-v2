import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { detectGit, findCandidates, Git, redact } from '../src/main/git.ts'

test('fetch and pull use configured upstream and preserve local changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'repozuno-git-test-'))
  try {
    const root = await realpath(dir)
    const detected = await detectGit('', root)
    assert.equal(detected.state, 'ready')
    if (detected.state !== 'ready') return
    const cmd = (cwd: string, ...args: string[]) => execFileSync(detected.path, [
      '-c', 'user.name=Repozuno Tests', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', ...args,
    ], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    const origin = join(root, 'remote.git')
    const seed = join(root, 'seed')
    const clone = join(root, 'clone with spaces')
    const worktree = join(root, 'linked worktree')
    cmd(root, 'init', '--bare', origin)
    cmd(root, 'init', '-b', 'development', seed)
    await writeFile(join(seed, 'example.txt'), 'initial\n')
    cmd(seed, 'add', 'example.txt')
    cmd(seed, 'commit', '-m', 'Initial commit')
    cmd(seed, 'push', origin, 'development')
    cmd(root, 'clone', '--origin', 'work', '--branch', 'development', origin, clone)
    cmd(clone, 'worktree', 'add', '-b', 'other', worktree)
    const git = new Git(detected.path)
    const first = await git.inspect(clone)
    assert.equal(first.branch, 'development')
    assert.equal(first.upstream, 'work/development')
    assert.equal(first.remote, 'work')
    assert.equal(first.commonDir, (await git.inspect(worktree)).commonDir)
    assert((await findCandidates(root)).includes(worktree))
    assert(!(await findCandidates(root)).includes(origin))

    await writeFile(join(seed, 'example.txt'), 'remote update\n')
    cmd(seed, 'commit', '-am', 'Remote change')
    cmd(seed, 'push', origin, 'development')
    const headBefore = cmd(clone, 'rev-parse', 'HEAD')
    const fetched = await git.operate(first, 'fetch', () => false)
    assert.equal(fetched.result.outcome, 'success', fetched.result.message)
    assert.equal(fetched.repo?.behind, 1)
    assert.equal(cmd(clone, 'rev-parse', 'HEAD'), headBefore)

    await writeFile(join(clone, 'local.txt'), 'untracked\n')
    const dirty = await git.operate(first, 'pull', () => false)
    assert.equal(dirty.result.outcome, 'skipped')
    assert.match(dirty.result.message, /local changes/i)
    assert.equal(cmd(clone, 'rev-parse', 'HEAD'), headBefore)
    await rm(join(clone, 'local.txt'))
    const pulled = await git.operate(first, 'pull', () => false)
    assert.equal(pulled.result.outcome, 'success', pulled.result.output)
    assert.equal(pulled.result.pulled, true)
    assert.equal(cmd(clone, 'rev-parse', 'HEAD'), cmd(seed, 'rev-parse', 'HEAD'))

    await writeFile(join(clone, 'side.txt'), 'different history\n')
    cmd(clone, 'add', 'side.txt')
    cmd(clone, 'commit', '-m', 'Local commit')
    await writeFile(join(seed, 'example.txt'), 'third remote revision\n')
    cmd(seed, 'commit', '-am', 'Second remote change')
    cmd(seed, 'push', origin, 'development')
    const diverged = await git.operate(first, 'pull', () => false)
    assert.equal(diverged.result.outcome, 'skipped')
    assert.match(diverged.result.message, /diverged/i)
    assert.equal(diverged.result.fetched, true)
    assert.equal(diverged.result.pulled, false)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
})

test('redacts credentials from Git diagnostics', () => {
  const value = redact('https://john:secret@github.com/path?token=abc&x=1 ghp_sample Authorization: Bearer test')
  assert.equal(value, 'https://[redacted]@github.com/path?token=[redacted]&x=1 [redacted] Authorization: Bearer [redacted]')
})
