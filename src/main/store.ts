import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { defaultSettings } from '../shared/model.ts'
import type { Result, Settings, Workspace } from '../shared/model.ts'

interface RepoMeta {
  excluded: number
  last_fetch: string
  last_pull: string
}

export class Store {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS repository (
        workspace_id INTEGER REFERENCES workspace(id) ON DELETE CASCADE,
        path TEXT NOT NULL, excluded INTEGER NOT NULL DEFAULT 0,
        last_fetch TEXT NOT NULL DEFAULT '', last_pull TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (workspace_id, path)
      );
      CREATE TABLE IF NOT EXISTS result (
        id INTEGER PRIMARY KEY, workspace_id INTEGER REFERENCES workspace(id) ON DELETE CASCADE,
        data TEXT NOT NULL
      );
    `)
  }

  close() {
    this.db.close()
  }

  get settings(): Settings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'user'").get()
    return row ? { ...defaultSettings, ...JSON.parse(String(row.value)) } : { ...defaultSettings }
  }

  saveSettings(patch: Partial<Settings>) {
    this.db.prepare("INSERT OR REPLACE INTO settings VALUES ('user', ?)")
      .run(JSON.stringify({ ...this.settings, ...patch }))
  }

  get workspaces(): Workspace[] {
    return this.db.prepare('SELECT id, name, path FROM workspace ORDER BY name COLLATE NOCASE')
      .all() as unknown as Workspace[]
  }

  addWorkspace(name: string, path: string): number {
    this.db.prepare('INSERT OR IGNORE INTO workspace (name, path) VALUES (?, ?)').run(name, path)
    return Number(this.db.prepare('SELECT id FROM workspace WHERE path = ?').get(path)?.id)
  }

  renameWorkspace(id: number, name: string) {
    this.db.prepare('UPDATE workspace SET name = ? WHERE id = ?').run(name, id)
  }

  removeWorkspace(id: number) {
    this.db.prepare('DELETE FROM workspace WHERE id = ?').run(id)
  }

  metadata(id: number) {
    const rows = this.db.prepare('SELECT path, excluded, last_fetch, last_pull FROM repository WHERE workspace_id = ?')
      .all(id) as unknown as (RepoMeta & { path: string })[]
    return new Map(rows.map((row) => [row.path, row]))
  }

  include(id: number, path: string, included: boolean) {
    this.db.prepare(`INSERT INTO repository (workspace_id, path, excluded) VALUES (?, ?, ?)
      ON CONFLICT (workspace_id, path) DO UPDATE SET excluded = excluded.excluded`)
      .run(id, path, Number(!included))
  }

  record(id: number, result: Result) {
    this.transaction(() => {
      if (result.fetched || result.pulled) {
        this.db.prepare(`INSERT INTO repository (workspace_id, path, last_fetch, last_pull)
          VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, path) DO UPDATE SET
          last_fetch = COALESCE(NULLIF(excluded.last_fetch, ''), last_fetch),
          last_pull = COALESCE(NULLIF(excluded.last_pull, ''), last_pull)`)
          .run(id, result.path, result.fetched ? result.at : '', result.pulled ? result.at : '')
      }
      this.db.prepare('INSERT INTO result (workspace_id, data) VALUES (?, ?)').run(id, JSON.stringify(result))
      this.db.exec('DELETE FROM result WHERE id NOT IN (SELECT id FROM result ORDER BY id DESC LIMIT 1000)')
    })
  }

  activity(id: number): Result[] {
    return this.db.prepare('SELECT data FROM result WHERE workspace_id = ? ORDER BY id DESC LIMIT 100')
      .all(id).map((row) => JSON.parse(String(row.data)))
  }

  importLegacy(file: string, sanitize: (text: string) => string): number {
    if (!existsSync(file)) throw new Error('The Repozuno v1 database could not be found.')
    if (this.db.prepare("SELECT 1 FROM settings WHERE key = 'v1-imported'").get()) return 0
    const source = new DatabaseSync(file, { readOnly: true })
    try {
      const oldWorkspaces = source.prepare('SELECT id, name, path FROM workspace').all()
      const oldMetadata = source.prepare('SELECT * FROM repository')
      const history = source.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 1000').all().reverse()
      this.transaction(() => {
        const ids = new Map(oldWorkspaces.map((row) => [
          Number(row.id), this.addWorkspace(String(row.name), String(row.path)),
        ]))
        const owners = new Map<string, number[]>()
        const insertRepo = this.db.prepare(`INSERT OR IGNORE INTO repository
          (workspace_id, path, excluded, last_fetch, last_pull) VALUES (?, ?, ?, ?, ?)`)
        for (const row of oldMetadata.iterate()) {
          const id = ids.get(Number(row.workspace_id))
          const path = String(row.path)
          if (id === undefined) continue
          insertRepo.run(id, path, Number(row.excluded), String(row.last_fetch), String(row.last_pull))
          owners.set(path, [...(owners.get(path) ?? []), id])
        }
        const insertResult = this.db.prepare('INSERT INTO result (workspace_id, data) VALUES (?, ?)')
        for (const row of history) {
          const path = String(row.path)
          const result = {
            path, action: row.action, outcome: row.outcome, at: row.at,
            message: sanitize(String(row.message)), output: sanitize(String(row.output)),
            fetched: false, pulled: false,
          }
          for (const id of owners.get(path) ?? []) insertResult.run(id, JSON.stringify(result))
        }
        this.db.exec("INSERT INTO settings VALUES ('v1-imported', 'true')")
        if (!this.settings.workspaceId && ids.size) this.saveSettings({ workspaceId: ids.values().next().value })
      })
      return oldWorkspaces.length
    } finally {
      source.close()
    }
  }

  private transaction(run: () => void) {
    this.db.exec('BEGIN')
    try {
      run()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
