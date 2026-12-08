import { createRoot } from 'react-dom/client'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, ArrowUpRight, Check,
  ChevronRight, CircleAlert, CircleHelp, FolderGit2, FolderOpen, FolderPlus,
  GitBranch, GitFork, CircleUserRound, HardDriveDownload, ListFilter, LoaderCircle, Plus,
  RefreshCw, Search, Settings2, Square, X,
} from 'lucide-react'
import type { Action, DesktopApi, Repository, Result, Snapshot, Theme } from '../shared/model.ts'
import brand from '../../build/logo.png'
import './style.css'

declare global {
  interface Window { repozuno: DesktopApi }
}

const api = window.repozuno
const actionLabel: Record<Action, string> = {
  scan: 'Local scan', refresh: 'Refresh', fetch: 'Fetch', pull: 'Pull',
}

const outcomeLabel: Record<Result['outcome'], string> = {
  success: 'Complete', unchanged: 'Up to date', skipped: 'Skipped', failed: 'Failed', cancelled: 'Cancelled',
}

function repoStatus(repo: Repository) {
  if (repo.error) return ['Unavailable', 'red']
  if (repo.inProgress) return ['Git operation', 'amber']
  if (repo.detached) return ['Detached HEAD', 'amber']
  if (repo.unborn) return ['No commits', 'neutral']
  if (repo.dirty) return ['Local changes', 'amber']
  if (!repo.upstream) return ['No upstream', 'neutral']
  if (repo.ahead && repo.behind) return ['Diverged', 'amber']
  if (repo.behind) return ['Behind', 'blue']
  if (repo.ahead) return ['Ahead', 'blue']
  return ['Up to date', 'green']
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date)
}

function App() {
  const [data, setData] = useState<Snapshot>()
  const [view, setView] = useState<'workspace' | 'activity' | 'settings'>('workspace')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [detail, setDetail] = useState('')
  const [rename, setRename] = useState('')
  const [notice, setNotice] = useState<{ text: string; tone?: 'problem' | 'warning' }>()
  const scrollRef = useRef<HTMLDivElement>(null)
  const drawerRef = useRef<HTMLDialogElement>(null)
  const drawerTriggerRef = useRef<HTMLButtonElement>(null)
  const repo = data?.repositories.find((item) => item.path === detail)

  function perform(work: () => Promise<unknown>) {
    void work().catch((error: Error) => setNotice({
      text: error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), tone: 'problem',
    }))
  }

  useEffect(() => {
    const unsubscribe = api.onChange(setData)
    const unsubscribeClose = api.onCloseBlocked(() => {
      setNotice({ text: 'Git operations are still running. Cancel pending work or wait for them to finish.', tone: 'warning' })
      scrollRef.current?.scrollTo(0, 0)
    })
    perform(() => api.snapshot().then(setData))
    return () => { unsubscribe(); unsubscribeClose() }
  }, [])

  useLayoutEffect(() => {
    if (data) document.documentElement.dataset.theme = data.colorScheme
  }, [data?.colorScheme])

  useLayoutEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
  }, [view, data?.settings.workspaceId])

  useLayoutEffect(() => {
    if (!repo) return
    const drawer = drawerRef.current
    const trigger = drawerTriggerRef.current
    drawer?.showModal()
    return () => {
      drawer?.close()
      trigger?.focus({ preventScroll: true })
    }
  }, [repo?.path])

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    return (data?.repositories ?? []).filter((repo) => (
      [repo.name, repo.branch, repo.path].some((field) => field.toLowerCase().includes(term)) &&
      (filter === 'all' || (filter === 'included' && repo.included) ||
        (filter === 'behind' && repo.behind > 0) ||
        (filter === 'attention' && ['amber', 'red'].includes(repoStatus(repo)[1])))
    ))
  }, [data?.repositories, query, filter])

  if (!data) return <div className="boot"><img src={brand} alt="" /><p>{notice?.text ?? 'Opening Repozuno…'}</p></div>

  const workspace = data.workspaces.find((item) => item.id === data.settings.workspaceId)
  const batch = data.batch?.workspaceId === workspace?.id ? data.batch : null
  const busy = !!batch && batch.stage !== 'done'
  const done = batch?.stage === 'done'
  const ready = data.git.state === 'ready'
  const included = data.repositories.filter((item) => item.included)
  const failed = batch?.results.filter((item) => item.outcome === 'failed').length ?? 0
  const skipped = batch?.results.filter((item) => item.outcome === 'skipped').length ?? 0
  const results = new Map(batch?.results.map((item) => [item.path, item]))
  const behind = data.repositories.filter((item) => item.behind > 0).length
  const dirty = data.repositories.filter((item) => item.dirty).length

  function switchWorkspace(id: number) {
    setView('workspace')
    setQuery('')
    setFilter('all')
    setDetail('')
    setRename('')
    perform(() => api.selectWorkspace(id))
  }

  function add() {
    setView('workspace')
    setQuery('')
    setFilter('all')
    setDetail('')
    perform(api.addWorkspace)
  }

  const importLegacy = () => perform(async () => {
    const count = await api.importLegacy()
    setView('workspace')
    setNotice({ text: count ? 'Imported ' + count + ' workspace' + (count === 1 ? '.' : 's.') : 'Your v1 workspaces are already imported.' })
  })

  const fetchAllowed = ready && !busy && included.length > 0
  const section = view === 'workspace' ? (workspace?.name ?? 'Workspaces') : view === 'activity' ? 'Activity' : 'Settings'

  return <div className="app-shell">
    <aside className="sidebar" aria-label="Navigation">
      <div className="brand"><img src={brand} alt="" /><div>Repozuno</div></div>
      <div className="nav-head"><span>Workspaces</span><button className="icon-button" title="Add workspace" aria-label="Add workspace" disabled={busy || !ready} onClick={add}><Plus size={17} /></button></div>
      <div className="workspace-list">
        {data.workspaces.map((item) => <button key={item.id}
          className={'nav-button ' + (view === 'workspace' && workspace?.id === item.id ? 'selected' : '')}
          title={item.name}
          aria-current={view === 'workspace' && workspace?.id === item.id ? 'page' : undefined}
          disabled={busy} onClick={() => switchWorkspace(item.id)}>
          <FolderGit2 size={17} /><span>{item.name}</span><ChevronRight className="nav-arrow" size={14} />
        </button>)}
        {!data.workspaces.length && <button className={'nav-button ' + (view === 'workspace' ? 'selected' : '')}
          onClick={() => setView('workspace')}><FolderOpen size={17} /><span>Overview</span></button>}
      </div>
      <div className="nav-tools">
        <button className={'nav-button ' + (view === 'activity' ? 'selected' : '')} title="Activity" onClick={() => setView('activity')}>
          <Activity size={17} /><span>Activity</span>
        </button>
        <button className={'nav-button ' + (view === 'settings' ? 'selected' : '')} title="Settings" onClick={() => setView('settings')}>
          <Settings2 size={17} /><span>Settings</span>
        </button>
      </div>
      <div className="sidebar-footer">
        <button className="account-nav" title={data.account.login ? '@' + data.account.login : 'GitHub account'} onClick={() => setView('settings')}>
          <span className="account-icon"><CircleUserRound size={18} /></span>
          <span><strong>{data.account.login ? '@' + data.account.login : 'GitHub account'}</strong><small>{data.account.state === 'signed-in' ? 'Connected' : 'Account settings'}</small></span>
          <ChevronRight size={14} className="nav-arrow" />
        </button>
      </div>
    </aside>

    <div className="main-content" ref={scrollRef}>
      <header className="top-bar"><div className="breadcrumbs"><span>{view === 'workspace' ? 'Workspaces' : 'Repozuno'}</span>
        {workspace && view === 'workspace' || view !== 'workspace' ? <><ChevronRight size={14} /><strong>{section}</strong></> : null}</div>
        <div className="actions">
          {['available', 'ready'].includes(data.update.state) && <button className="git-indicator" onClick={() => setView('settings')}>
            <HardDriveDownload size={14} /> {data.update.state === 'ready' ? 'Update ready' : 'Update available'}
          </button>}
        <button className="git-indicator" title={data.git.state === 'ready' ? data.git.path : 'Open Git settings'}
          onClick={() => setView('settings')}><i className={ready ? 'ok' : 'pending'} />
          {data.git.state === 'checking' ? 'Checking Git' : data.git.state === 'ready' ? 'Git ' + data.git.version : 'Git setup required'}
        </button></div>
      </header>
      <div className="page">
        {notice && <div className={'notice ' + (notice.tone ?? '')} role={notice.tone ? 'alert' : 'status'}>
          {notice.tone ? <CircleAlert size={17} /> : <Check size={17} />}<span>{notice.text}</span>
          <button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice(undefined)}><X size={16} /></button>
        </div>}

        {data.git.state === 'missing' && view !== 'settings' && <div className="setup-callout" role="status">
          <span className="feature-icon"><HardDriveDownload size={24} /></span>
          <div><strong>Git is required</strong><p>{data.git.message}</p></div>
          <div className="actions">
            <button onClick={() => perform(() => api.openLink('git'))}>Install Git <ArrowUpRight size={15} /></button>
            <button onClick={() => perform(api.chooseGit)}>Choose Git</button>
            <button className="primary" onClick={() => perform(api.checkGit)}><RefreshCw size={15} /> Check again</button>
          </div>
        </div>}

        {view === 'workspace' && <>
          <div className="page-heading">
            <div>{workspace && <div className="eyepath" title={workspace.path}><FolderOpen size={14} /> {workspace.path}</div>}
              <h1>{workspace?.name ?? 'Workspaces'}</h1>
              <p>{workspace ? 'Manage the Git repositories in this workspace.' : 'Manage and sync multiple Git repositories in one place.'}</p>
            </div>
            {workspace && <div className="actions">
              <button onClick={() => perform(() => api.run('refresh'))} disabled={!ready || busy}><RefreshCw size={16} /> Refresh</button>
              <button onClick={() => perform(() => api.run('fetch'))} disabled={!fetchAllowed}><ArrowDownToLine size={17} /> Fetch all</button>
              <button className="primary" onClick={() => perform(() => api.run('pull'))} disabled={!fetchAllowed}><GitFork size={17} /> Pull all</button>
            </div>}
          </div>

          {!workspace ? <div className="empty welcome">
            <span className="feature-icon"><FolderGit2 size={31} strokeWidth={1.6} /></span>
            <h2>Add your first workspace</h2>
            <p>Choose a Git repository or a folder containing your repositories.</p>
            <div className="actions">
              <button className="primary" disabled={!ready} onClick={add}><Plus size={17} /> Add workspace</button>
              {data.legacyFound && <button disabled={busy} onClick={importLegacy}>Import from v1 <ArrowRight size={15} /></button>}
            </div>
          </div> : <>
            <section className="stats" aria-label="Workspace statistics">
              <Stat label="Repositories" value={data.repositories.length} icon={<FolderGit2 size={19} />} note={included.length + ' included in batches'} />
              <Stat label="Behind upstream" value={behind} icon={<ArrowDown size={19} />} note="Based on the last fetch" />
              <Stat label="Local changes" value={dirty} icon={<GitBranch size={19} />} note="Skipped by Pull all" />
            </section>
            {batch && (busy || batch.action !== 'scan' || batch.error) && <section className={'batch ' + (batch.error ? 'problem' : '')} aria-label="Batch progress">
              <div className="batch-line" role="status">
                {busy ? <LoaderCircle className="spin" size={18} /> : batch.error ? <CircleAlert size={18} /> : <Check size={19} />}
                <div><strong>{batch.error || (batch.stage === 'discovering' ? 'Scanning workspace' :
                  actionLabel[batch.action] + (done ? ' finished' : ' in progress'))}</strong>
                  {batch.stage !== 'discovering' && <span>{batch.results.length} / {batch.total} processed
                    {busy ? ' · ' + batch.running.length + ' running' : ''}
                    {failed ? ' · ' + failed + ' failed' : ''}{skipped ? ' · ' + skipped + ' skipped' : ''}</span>}</div>
                {busy && <button disabled={batch.cancelling} onClick={() => perform(api.cancel)}><Square size={14} />{batch.cancelling ? 'Cancelling…' : 'Cancel pending'}</button>}
                {done && failed > 0 && <button onClick={() => perform(api.retry)}><RefreshCw size={14} /> Retry failed</button>}
              </div>
              {busy && <progress aria-label="Repository batch progress" max={Math.max(1, batch.total)} value={batch.stage === 'discovering' ? undefined : batch.results.length} />}
            </section>}
            <section className="repository-panel" aria-label="Repositories">
              <div className="table-toolbar">
                <div><h2>Repositories</h2><span className="count">{visible.length}</span></div>
                <div className="table-controls">
                  <label className="search"><Search size={16} /><input aria-label="Search repositories" value={query}
                    placeholder="Search repositories" onChange={(event) => setQuery(event.target.value)} /></label>
                  <label className="filter"><ListFilter size={16} aria-hidden="true" />
                    <select className="select-control" aria-label="Filter repositories" value={filter} onChange={(event) => setFilter(event.target.value)}>
                      <option value="all">All statuses</option><option value="attention">Needs attention</option>
                      <option value="behind">Behind upstream</option><option value="included">Included in batches</option>
                    </select>
                  </label>
                </div>
              </div>
              {visible.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Repository table"><table>
                <thead><tr><th scope="col">Use</th><th scope="col">Repository</th><th scope="col">Branch</th>
                  <th scope="col">Status</th><th scope="col">Sync</th><th scope="col">Last fetch</th></tr></thead>
                <tbody>{visible.map((item) => {
                  const [label, color] = repoStatus(item)
                  const result = results.get(item.path)
                  const running = batch?.running.includes(item.path)
                  return <tr key={item.path}>
                    <td><label className="repo-toggle"><input type="checkbox" aria-label={'Include ' + item.name} checked={item.included} disabled={busy}
                      onChange={(event) => perform(() => api.setIncluded(item.path, event.target.checked))} /></label></td>
                    <td><button className="repo-name" onClick={(event) => {
                      drawerTriggerRef.current = event.currentTarget
                      setDetail(item.path)
                    }} title={item.path}>
                      <span className="repo-icon"><FolderGit2 size={16} /></span><span>{item.name}</span></button></td>
                    <td><span className="branch" title={[item.branch, item.upstream].filter(Boolean).join(' → ') || undefined}><GitBranch size={14} /><span>{item.branch || '—'}</span></span></td>
                    <td>{running ? <Badge color="blue"><LoaderCircle size={13} className="spin" /> Running</Badge> :
                      result && ['failed', 'skipped', 'cancelled'].includes(result.outcome) ?
                        <Badge color={result.outcome === 'failed' ? 'red' : 'amber'} title={result.message}>{outcomeLabel[result.outcome]}</Badge> :
                        <Badge color={color} title={item.error || undefined}>{label}</Badge>}</td>
                    <td><span className="sync-count" title={item.upstream || 'No upstream'}><ArrowUp size={13} /> {item.ahead}
                      <ArrowDown size={13} /> {item.behind}</span></td>
                    <td className="muted fetch-time">{formatDate(item.lastFetch)}</td>
                  </tr>
                })}</tbody>
              </table></div> : <div className="empty compact"><FolderGit2 size={26} />
                <h3>{busy && batch?.stage === 'discovering' ? 'Scanning folders…' : data.repositories.length ? 'No matching repositories' : 'No repositories found'}</h3>
                {!busy && <p>{data.repositories.length ? 'Try another search or filter.' : 'Repozuno scans the selected folder and its immediate subfolders.'}</p>}
              </div>}
              <footer className="table-footer"><span>{included.length} included in workspace operations</span>
                <span>{data.settings.concurrency} parallel slots</span></footer>
            </section>
          </>}
        </>}

        {view === 'activity' && <>
          <div className="page-heading"><div><h1>Activity</h1><p>{workspace ? 'Recent operations in ' + workspace.name : 'Operation results will appear here.'}</p></div></div>
          <div className="repository-panel activity-panel">{data.activity.length ? data.activity.map((result, index) =>
            <details key={result.at + result.path + index}>
              <summary><span className="repo-icon">{result.outcome === 'failed' ? <CircleAlert size={17} /> : <Activity size={17} />}</span>
                <span><strong>{result.path.split(/[/\\]/).pop()}</strong><small>{actionLabel[result.action]} · {result.message}</small></span>
                <span className="activity-time">{formatDate(result.at)}</span>
                <Badge color={result.outcome === 'failed' ? 'red' : result.outcome === 'skipped' ? 'amber' : 'neutral'}>{outcomeLabel[result.outcome]}</Badge>
              </summary>
              <div className="activity-details"><div className="eyepath">{result.path}</div>{result.output && <pre>{result.output}</pre>}</div>
            </details>) : <div className="empty compact"><Activity size={26} /><h3>No activity yet</h3><p>Run Refresh, Fetch all or Pull all to see repository results.</p></div>}</div>
        </>}

        {view === 'settings' && <>
          <div className="page-heading"><div><h1>Settings</h1><p>Configure Git, your GitHub account and app updates.</p></div></div>
          <div className="settings-grid">
            <section className="setting-card">
              <h2><Settings2 size={19} /> General</h2>
              <label className="setting-row"><span><strong>Parallel operations</strong><small>Maximum repositories processed at once.</small></span>
                <select className="select-control" aria-label="Parallel operations" value={data.settings.concurrency}
                  onChange={(event) => perform(() => api.setSettings({ concurrency: Number(event.target.value), theme: data.settings.theme }))}>
                  {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </label>
              <label className="setting-row"><span><strong>Appearance</strong><small>Choose an app theme.</small></span>
                <select className="select-control" aria-label="Appearance" value={data.settings.theme}
                  onChange={(event) => perform(() => api.setSettings({ theme: event.target.value as Theme, concurrency: data.settings.concurrency }))}>
                  <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
                </select>
              </label>
            </section>
            <section className="setting-card">
              <h2><GitBranch size={19} /> Git installation</h2>
              <p>{data.git.state === 'ready' ? 'Git ' + data.git.version + ' detected.' : data.git.state === 'missing' ? data.git.message : 'Checking for Git…'}</p>
              {data.git.state === 'ready' && <p className="eyepath git-path" title={data.git.path}>{data.git.path}</p>}
              <div className="actions">
                {!ready && <button onClick={() => perform(() => api.openLink('git'))}>Install Git <ArrowUpRight size={15} /></button>}
                <button disabled={busy || data.git.state === 'checking'} onClick={() => perform(api.chooseGit)}>Choose Git</button>
                <button disabled={busy || data.git.state === 'checking'} onClick={() => perform(api.checkGit)}>Check again</button>
              </div>
            </section>
            <section className="setting-card" aria-label="GitHub account">
              <h2><CircleUserRound size={19} /> GitHub account</h2>
              {data.account.state === 'signed-in' ? <>
                <p>Connected as <strong>@{data.account.login}</strong></p>
                <button disabled={busy} onClick={() => perform(api.signOut)}>Sign out</button>
              </> : data.account.state === 'connecting' ? <>
                <p>{data.account.deviceCode ? 'Enter this code on GitHub to finish signing in.' : 'Complete sign-in in your browser.'}</p>
                {data.account.deviceCode && <p className="device-code">{data.account.deviceCode}</p>}
                <div className="actions">{data.account.deviceCode && <button onClick={() => perform(() => api.openLink('device'))}>Open GitHub <ArrowUpRight size={15} /></button>}
                  <button onClick={() => perform(api.cancelSignIn)}>Cancel sign-in</button></div>
              </> : <>
                <p>{data.account.message || (data.account.accounts?.length
                  ? 'Choose a saved GitHub account or sign in again.'
                  : 'Connect GitHub to fetch and pull private repositories over HTTPS.')}</p>
                {data.account.accounts?.length ? <label className="setting-row">
                  <span><strong>Saved GitHub account</strong></span>
                  <select className="select-control" disabled={busy || !ready} value="" onChange={(event) =>
                    perform(() => api.selectGitHubAccount(event.target.value))}>
                    <option value="" disabled>Choose an account</option>
                    {data.account.accounts.map((login) => <option key={login} value={login}>@{login}</option>)}
                  </select>
                </label> : null}
                <div className="actions">
                  <button className="primary" disabled={!ready || data.account.state === 'unavailable'} onClick={() => perform(() => api.signIn('browser'))}>
                    <CircleUserRound size={16} /> Sign in with GitHub</button>
                  {data.account.state === 'unavailable' ?
                    <button onClick={() => perform(() => api.openLink('gcm'))}>Get credential helper <ArrowUpRight size={15} /></button> :
                    <button disabled={!ready} onClick={() => perform(() => api.signIn('device'))}>Use device code</button>}
                </div>
              </>}
            </section>
            <section className="setting-card" aria-label="App updates">
              <h2><HardDriveDownload size={20} /> App updates <Badge color="neutral">v{data.version}</Badge></h2>
              <p>{data.update.message || ({
                idle: 'Check for a new stable release.', checking: 'Checking for updates…', current: 'You are on the latest version.',
                available: 'Version ' + data.update.version + ' is available.', downloading: 'Downloading update…',
                ready: 'Version ' + data.update.version + ' is ready to install.', error: 'Update check failed.',
                manual: 'Download an installer from GitHub Releases.',
              })[data.update.state]}</p>
              {data.update.notes && <p className="release-notes">{data.update.notes}</p>}
              {data.update.state === 'downloading' && <progress aria-label="Update download progress" max={100} value={data.update.percent ?? 0} />}
              <div className="actions">
                {data.update.state === 'available' && <button className="primary" onClick={() => perform(api.downloadUpdate)}>Download update</button>}
                {data.update.state === 'ready' && <button className="primary" disabled={busy} onClick={() => perform(api.installUpdate)}>Restart to update</button>}
                {['idle', 'current', 'error', 'checking'].includes(data.update.state) && <button disabled={data.update.state === 'checking'}
                  onClick={() => perform(api.checkUpdate)}><RefreshCw size={15} /> Check for updates</button>}
                <button onClick={() => perform(() => api.openLink('releases'))}>GitHub Releases <ArrowUpRight size={15} /></button>
              </div>
            </section>
            {workspace && <section className="setting-card">
              <h2><FolderOpen size={19} /> Current workspace</h2>
              <form className="workspace-form" onSubmit={(event) => {
                event.preventDefault()
                perform(() => api.renameWorkspace(workspace.id, rename).then(() => setRename('')))
              }}>
                <input aria-label="Workspace name" placeholder={workspace.name} maxLength={100} value={rename}
                  onChange={(event) => setRename(event.target.value)} required />
                <button disabled={!rename.trim()}>Rename</button>
              </form>
              <button disabled={busy} onClick={() => {
                if (window.confirm('Remove this workspace from Repozuno? Its folders and repositories stay on disk.')) {
                  perform(() => api.removeWorkspace(workspace.id))
                }
              }}>Remove workspace</button>
            </section>}
            {data.legacyFound && <section className="setting-card"><h2><FolderPlus size={19} /> Repozuno v1</h2>
              <p>Bring over workspaces, exclusions, fetch and pull times, and activity.</p>
              <button disabled={busy} onClick={importLegacy}>Import from v1</button>
            </section>}
          </div>
        </>}
      </div>
    </div>

    {repo && <dialog className="drawer" ref={drawerRef} aria-labelledby="repo-details-title"
      onCancel={(event) => { event.preventDefault(); setDetail('') }}
      onClick={(event) => { if (event.target === event.currentTarget) setDetail('') }}>
      <div className="drawer-content">
        <div className="drawer-head"><span className="feature-icon"><FolderGit2 size={24} /></span>
          <button autoFocus className="icon-button" aria-label="Close repository details" onClick={() => setDetail('')}><X size={20} /></button></div>
        <h2 id="repo-details-title">{repo.name}</h2><p className="eyepath" title={repo.path}>{repo.path}</p>
        <div className="actions"><button onClick={() => perform(() => api.openRepo(repo.path))}><FolderOpen size={16} /> Open folder</button>
          <button disabled={busy || !ready} onClick={() => perform(() => api.run('fetch', repo.path))}>Fetch</button>
          <button className="primary" disabled={busy || !ready} onClick={() => perform(() => api.run('pull', repo.path))}>Pull</button></div>
        <dl>
          <dt>Branch</dt><dd>{repo.branch || '—'}</dd><dt>Upstream</dt><dd>{repo.upstream || '—'}</dd>
          <dt>Last fetch</dt><dd>{formatDate(repo.lastFetch)}</dd><dt>Last pull</dt><dd>{formatDate(repo.lastPull)}</dd>
        </dl>
        {(results.get(repo.path) || repo.error) && <div className="detail-result"><CircleHelp size={17} />
          <div>{results.get(repo.path)?.message || repo.error}
            {results.get(repo.path)?.output && <pre>{results.get(repo.path)?.output}</pre>}</div>
        </div>}
      </div>
    </dialog>}
  </div>
}

function Badge({ color, children, title }: { color: string; children: React.ReactNode; title?: string }) {
  return <span className={'badge ' + color} title={title}>{children}</span>
}

function Stat({ label, value, icon, note }: { label: string; value: number; icon: React.ReactNode; note: string }) {
  return <div className="stat"><div><span>{label}</span><span className="stat-icon">{icon}</span></div>
    <strong>{value}</strong><small>{note}</small>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
