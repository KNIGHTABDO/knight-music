import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { app } from 'electron'
import schemaSQL from './schema.sql?raw'
import { log } from './log'

export type Row = Record<string, unknown>
export interface Statement {
  sql: string
  params?: SQLInputValue[]
}

/** Columns whose JSON shape the renderer passes as nested objects (Song.replayGain). */
const JSON_COLUMNS = new Set(['replayGain'])

export function accountDirectory(accountId: string): string {
  return join(app.getPath('userData'), 'Accounts', accountId)
}

/**
 * One SQLite file per account, same schema as the iOS app (LibraryDatabase.swift).
 * The renderer owns query logic; this class only executes SQL and reports which tables changed.
 */
export class LibraryDatabase {
  readonly db: DatabaseSync
  private columnCache = new Map<string, string[]>()

  constructor(readonly accountId: string, private onChange: (tables: string[]) => void) {
    const dir = accountDirectory(accountId)
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(join(dir, 'library.sqlite'))
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF;')
    this.migrate()
    log.info(`db opened for ${accountId}`)
  }

  private migrate(): void {
    const version = Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version)
    if (version < 1) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(schemaSQL)
        this.db.exec('PRAGMA user_version = 1')
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    }
  }

  all(sql: string, params: SQLInputValue[] = []): Row[] {
    return this.db.prepare(sql).all(...params) as Row[]
  }

  get(sql: string, params: SQLInputValue[] = []): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined
  }

  /** Runs statements in one transaction and notifies listeners of `tables` when anything changed. */
  write(statements: Statement[], tables: string[]): number {
    let changes = 0
    this.transaction(() => {
      for (const s of statements) changes += Number(this.db.prepare(s.sql).run(...(s.params ?? [])).changes)
    })
    if (changes > 0) this.onChange(tables)
    return changes
  }

  /**
   * Inserts or updates rows keyed by `key`, writing only rows whose values differ (keeps FTS triggers and
   * change notifications quiet when a sync brings nothing new). With `sweep`, rows missing from `rows`
   * are deleted (optionally limited by `sweepWhere`).
   */
  upsert(table: string, rows: Row[], key: string[], sweep = false, sweepWhere?: Statement): number {
    const columns = this.columns(table)
    let changes = 0
    this.transaction(() => {
      if (rows.length > 0) {
        // Every column is written (absent fields become NULL): rows are whole server objects, so a missing
        // `starred` means "not starred" rather than "unknown".
        const cols = columns
        const quoted = cols.map((c) => `"${c}"`)
        const updates = cols.filter((c) => !key.includes(c))
        const set = updates.map((c) => `"${c}" = excluded."${c}"`).join(', ')
        const differs = updates.map((c) => `"${c}" IS NOT excluded."${c}"`).join(' OR ')
        const sql =
          `INSERT INTO "${table}" (${quoted.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
          (updates.length
            ? `ON CONFLICT(${key.map((k) => `"${k}"`).join(', ')}) DO UPDATE SET ${set} WHERE ${differs}`
            : 'ON CONFLICT DO NOTHING')
        const stmt = this.db.prepare(sql)
        for (const row of rows) changes += Number(stmt.run(...cols.map((c) => toSQL(c, row[c]))).changes)
      }
      if (sweep) {
        this.db.exec('CREATE TEMP TABLE IF NOT EXISTS _keep (k TEXT PRIMARY KEY)')
        this.db.exec('DELETE FROM _keep')
        const ins = this.db.prepare('INSERT OR IGNORE INTO _keep (k) VALUES (?)')
        const keyExpr = key.length === 1 ? `"${key[0]}"` : key.map((k) => `"${k}"`).join(` || char(31) || `)
        for (const row of rows) ins.run(key.map((k) => String(row[k])).join('\u001f'))
        const where = sweepWhere ? ` AND (${sweepWhere.sql})` : ''
        changes += Number(
          this.db.prepare(`DELETE FROM "${table}" WHERE ${keyExpr} NOT IN (SELECT k FROM _keep)${where}`).run(...(sweepWhere?.params ?? [])).changes
        )
      }
    })
    if (changes > 0) this.onChange([table])
    return changes
  }

  close(): void {
    this.db.close()
  }

  private columns(table: string): string[] {
    let cols = this.columnCache.get(table)
    if (!cols) {
      cols = (this.db.prepare(`PRAGMA table_info("${table}")`).all() as Row[]).map((r) => String(r.name))
      this.columnCache.set(table, cols)
    }
    return cols
  }

  private transaction(body: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      body()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
}

function toSQL(column: string, value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null
  if (JSON_COLUMNS.has(column) && typeof value === 'object') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') return value
  if (value instanceof Uint8Array) return value
  return JSON.stringify(value)
}

export function deleteAccountFiles(accountId: string): void {
  rmSync(accountDirectory(accountId), { recursive: true, force: true })
}
