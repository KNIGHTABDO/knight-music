import { app, BrowserWindow, ipcMain } from 'electron'
import type { SQLInputValue } from 'node:sqlite'
import { accounts, type ServerAccount } from './accounts'
import { files } from './files'
import { LibraryDatabase, type Row, type Statement } from './db'
import { log } from './log'
import { secrets } from './secrets'

let database: LibraryDatabase | undefined
let pending = new Set<string>()
let flushTimer: NodeJS.Timeout | undefined

/** Coalesces change notifications so a sync burst re-runs each live query once, not per batch. */
function notify(tables: string[]): void {
  for (const t of tables) pending.add(t)
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    const list = [...pending]
    pending = new Set()
    flushTimer = undefined
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('db:changed', list)
  }, 60)
}

function db(): LibraryDatabase {
  if (!database) throw new Error('No library open (not logged in)')
  return database
}

export function registerIPC(): void {
  ipcMain.handle('db:open', (_e, accountId: string) => {
    if (database?.accountId === accountId) return
    database?.close()
    database = new LibraryDatabase(accountId, notify)
  })
  ipcMain.handle('db:close', () => {
    database?.close()
    database = undefined
  })
  ipcMain.handle('db:all', (_e, sql: string, params?: SQLInputValue[]) => db().all(sql, params))
  ipcMain.handle('db:get', (_e, sql: string, params?: SQLInputValue[]) => db().get(sql, params))
  ipcMain.handle('db:write', (_e, statements: Statement[], tables: string[]) => db().write(statements, tables))
  ipcMain.handle(
    'db:upsert',
    (_e, table: string, rows: Row[], key: string[], sweep?: boolean, sweepWhere?: Statement) =>
      db().upsert(table, rows, key, sweep, sweepWhere)
  )

  ipcMain.handle('files:download', (e, url: string, rel: string, jobId: string) => files.download(url, rel, jobId, e.sender))
  ipcMain.handle('files:cancel', (_e, jobId: string) => files.cancel(jobId))
  ipcMain.handle('files:exists', (_e, rel: string) => files.exists(rel))
  ipcMain.handle('files:list', (_e, relDir: string) => files.list(relDir))
  ipcMain.handle('files:remove', (_e, rel: string) => files.remove(rel))
  ipcMain.handle('files:readText', (_e, rel: string) => files.readText(rel))
  ipcMain.handle('files:writeText', (_e, rel: string, text: string) => files.writeText(rel, text))
  ipcMain.handle('secrets:get', (_e, key: string) => secrets.get(key))
  ipcMain.handle('secrets:set', (_e, key: string, value?: string) => secrets.set(key, value))
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('accounts:list', () => accounts.list())
  ipcMain.handle('accounts:save', (_e, account: ServerAccount, password?: string) => accounts.save(account, password))
  ipcMain.handle('accounts:setActive', (_e, id?: string) => accounts.setActive(id))
  ipcMain.handle('accounts:password', (_e, id: string) => accounts.password(id))
  ipcMain.handle('accounts:remove', (_e, id: string) => {
    if (database?.accountId === id) {
      database.close()
      database = undefined
    }
    accounts.remove(id)
  })

  ipcMain.on('log', (_e, level: string, category: string, message: string) => log.write(level, category, message))
}
