import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseGitHubAccounts } from '../src/main/auth.ts'
import { command } from '../src/main/git.ts'

test('reads saved accounts from the terminal stream used by GCM 3', async () => {
  const args = ['-e', 'process.stderr.write("octocat\\r\\nwork_account\\r\\n")']
  assert.equal(await command(process.execPath, args, process.cwd()), '')
  const output = await command(process.execPath, args, process.cwd(), { includeStderr: true })
  assert.deepEqual(parseGitHubAccounts(output), ['octocat', 'work_account'])
})

test('accepts older helper stdout and ignores diagnostics, tokens and duplicate accounts', async () => {
  const args = ['-e', 'process.stdout.write("octocat\\n"); process.stderr.write("Octocat\\nwarning: diagnostic\\nghp_exampletoken\\n")']
  const output = await command(process.execPath, args, process.cwd(), { includeStderr: true })
  assert.deepEqual(parseGitHubAccounts(output).map((login) => login.toLowerCase()), ['octocat'])
})
