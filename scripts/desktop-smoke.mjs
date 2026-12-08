import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron as electron } from 'playwright'

const folder = await mkdtemp(join(tmpdir(), 'repozuno-desktop-test-'))
let app
try {
  const workspace = join(folder, 'Fixture workspace')
  const repo = join(workspace, 'example-repo')
  await mkdir(repo, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
  git('init', '-b', 'main')
  await writeFile(join(repo, 'README.md'), 'Temporary test repository')
  git('add', '.')
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Repozuno Tests', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial commit')
  const data = join(folder, 'profile')
  const executablePath = process.env.REPOZUNO_SMOKE_EXECUTABLE
  const args = ['--user-data-dir=' + data]
  if (!executablePath) args.push('.')
  app = await electron.launch({ args, executablePath, timeout: 45_000 })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => console.error(error))
  await page.getByRole('heading', { name: 'Add your first workspace' }).waitFor()
  await page.getByRole('button', { name: /^Git \d/ }).waitFor()
  const actualProfile = await app.evaluate(({ app }) => app.getPath('userData'))
  const canonical = async (path) => {
    const location = await realpath(path)
    return process.platform === 'win32' ? location.toLowerCase() : location
  }
  assert.equal(await canonical(actualProfile), await canonical(data), 'Smoke test uses a temporary profile')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, workspace)
  await page.getByRole('button', { name: 'Add workspace', exact: true }).last().click()
  await page.getByRole('button', { name: 'example-repo' }).waitFor().catch(async (error) => {
    console.error((await page.locator('body').innerText()).slice(-1400))
    throw error
  })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByText('Refresh finished', { exact: true }).waitFor()
  if (process.env.REPOZUNO_SMOKE_SCREENSHOT) await page.screenshot({ path: process.env.REPOZUNO_SMOKE_SCREENSHOT })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('combobox', { name: 'Parallel operations' }).selectOption('10')
  await page.waitForFunction(async () => (await window.repozuno.snapshot()).settings.concurrency === 10)
  await page.getByRole('heading', { name: 'App updates' }).waitFor()
  const account = await page.evaluate(async () => (await window.repozuno.snapshot()).account)
  if (account.state === 'select-account') {
    await page.getByRole('combobox', { name: 'Saved GitHub account' }).selectOption(account.accounts[0])
    await page.waitForFunction(async () => (await window.repozuno.snapshot()).account.state === 'signed-in')
  } else if (account.state !== 'signed-in') {
    await page.getByRole('button', { name: 'Sign in with GitHub' }).waitFor()
  }
  if (executablePath) {
    assert.notEqual(account.state, 'unavailable', 'Bundled credential helper is available')
    assert.equal(await page.getByRole('button', { name: 'Check for updates' }).count(), 0, 'Preview uses a manual update link')
  }

  const appearance = page.getByRole('combobox', { name: 'Appearance' })
  for (const [theme, background, menu] of [
    ['dark', 'rgb(16, 25, 21)', 'rgb(23, 33, 28)'],
    ['light', 'rgb(246, 248, 245)', 'rgb(255, 255, 255)'],
  ]) {
    await appearance.selectOption(theme)
    await page.waitForFunction(({ theme, background }) =>
      document.documentElement.dataset.theme === theme && getComputedStyle(document.body).backgroundColor === background,
    { theme, background })
    assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), theme)
    await appearance.click()
    await page.waitForFunction(() => !!document.querySelector('select:open'))
    assert.equal(await appearance.evaluate((select) => getComputedStyle(select, '::picker(select)').backgroundColor), menu)
    await page.keyboard.press('Escape')
  }

  await appearance.selectOption('system')
  await page.waitForFunction(async () => (await window.repozuno.snapshot()).settings.theme === 'system')
  const systemDark = await app.evaluate(({ nativeTheme }) => {
    if (nativeTheme.themeSource !== 'system') throw new Error('System appearance was not selected')
    return nativeTheme.shouldUseDarkColors
  })
  await page.waitForFunction((scheme) => document.documentElement.dataset.theme === scheme, systemDark ? 'dark' : 'light')
  await appearance.selectOption('dark')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')

  await page.getByRole('button', { name: 'Fixture workspace' }).click()
  const repository = page.getByRole('button', { name: 'example-repo' })
  await repository.waitFor()
  await page.waitForFunction(async () => (await window.repozuno.snapshot()).batch?.stage === 'done')
  const filter = page.getByRole('combobox', { name: 'Filter repositories' })
  await filter.press('Space')
  await page.waitForFunction(() => !!document.querySelector('select:open'), undefined, { timeout: 5000 })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('[aria-label="Filter repositories"]')?.value === 'attention',
    undefined, { timeout: 5000 })
  await filter.selectOption('all')
  await repository.click()
  const drawer = page.getByRole('dialog', { name: 'example-repo' })
  await drawer.waitFor()
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  assert(await repository.evaluate((button) => document.activeElement === button), 'Closing details restores repository focus')

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(780, 540))
  await page.waitForFunction(() => innerWidth <= 800)
  assert(await page.getByRole('region', { name: 'Repository table' }).evaluate((table) =>
    table.scrollWidth <= table.clientWidth && getComputedStyle(table.querySelector('th')).position === 'sticky'),
  'Repository columns and the sticky header fit a compact window')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5))
  await page.waitForFunction(() => innerWidth < 560)
  assert(await page.locator('.main-content').evaluate((pane) => pane.scrollWidth <= pane.clientWidth),
    'At 150% zoom, horizontal scrolling stays inside the table')

  console.log('Desktop startup, Git detection, workspace scan, themes, picker keyboard, drawer focus, and compact layout passed.')
  await app.close()
  app = undefined

  if (process.platform === 'win32' && !executablePath) {
    const absent = join(folder, 'no-system-git')
    const launch = join(folder, 'missing-git-launch.cjs')
    const root = process.cwd()
    await writeFile(launch, [
      ...['PATH', 'ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].map((name) =>
        'process.env[' + JSON.stringify(name) + '] = ' + JSON.stringify(absent)),
      'require("electron").app.setAppPath(' + JSON.stringify(root) + ')',
      'require(' + JSON.stringify(resolve('out/main.cjs')) + ')',
    ].join('\n'))
    app = await electron.launch({ args: ['--user-data-dir=' + join(folder, 'missing-git'), launch] })
    const missing = await app.firstWindow()
    await missing.getByText('Git is required', { exact: true }).waitFor().catch(async (error) => {
      console.error((await missing.locator('body').innerText()).slice(-1400))
      throw error
    })
    for (const name of ['Install Git', 'Choose Git', 'Check again']) {
      assert(await missing.getByRole('button', { name, exact: true }).isEnabled())
    }
    assert(await missing.getByRole('button', { name: 'Add workspace', exact: true }).last().isDisabled())
    await missing.getByRole('button', { name: 'Check again', exact: true }).click()
    await missing.getByText('Git is required', { exact: true }).waitFor()
    console.log('Missing Git shows setup controls and prevents repository operations.')
  }
} finally {
  await app?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.destroy()))
    .catch(() => {})
  await app?.close()
  await rm(folder, { recursive: true, force: true, maxRetries: 4 })
}
