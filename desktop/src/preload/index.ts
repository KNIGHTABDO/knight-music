import { contextBridge, ipcRenderer } from 'electron'

type Params = (string | number | bigint | null | Uint8Array)[]
interface Statement {
  sql: string
  params?: Params
}

const api = {
  db: {
    open: (accountId: string): Promise<void> => ipcRenderer.invoke('db:open', accountId),
    close: (): Promise<void> => ipcRenderer.invoke('db:close'),
    all: <T>(sql: string, params?: Params): Promise<T[]> => ipcRenderer.invoke('db:all', sql, params),
    get: <T>(sql: string, params?: Params): Promise<T | undefined> => ipcRenderer.invoke('db:get', sql, params),
    write: (statements: Statement[], tables: string[]): Promise<number> => ipcRenderer.invoke('db:write', statements, tables),
    upsert: (table: string, rows: object[], key: string[], sweep?: boolean, sweepWhere?: Statement): Promise<number> =>
      ipcRenderer.invoke('db:upsert', table, rows, key, sweep, sweepWhere),
    onChanged: (listener: (tables: string[]) => void): (() => void) => {
      const handler = (_e: unknown, tables: string[]) => listener(tables)
      ipcRenderer.on('db:changed', handler)
      return () => ipcRenderer.removeListener('db:changed', handler)
    }
  },
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    save: (account: unknown, password?: string): Promise<void> => ipcRenderer.invoke('accounts:save', account, password),
    setActive: (id?: string): Promise<void> => ipcRenderer.invoke('accounts:setActive', id),
    password: (id: string): Promise<string | undefined> => ipcRenderer.invoke('accounts:password', id),
    remove: (id: string): Promise<void> => ipcRenderer.invoke('accounts:remove', id)
  },
  /** File store under userData/files; play a stored file via `km-file://<relative path>`. */
  files: {
    download: (url: string, rel: string, jobId: string): Promise<number> => ipcRenderer.invoke('files:download', url, rel, jobId),
    cancel: (jobId: string): Promise<void> => ipcRenderer.invoke('files:cancel', jobId),
    exists: (rel: string): Promise<boolean> => ipcRenderer.invoke('files:exists', rel),
    list: (relDir: string): Promise<{ path: string; size: number }[]> => ipcRenderer.invoke('files:list', relDir),
    remove: (rel: string): Promise<void> => ipcRenderer.invoke('files:remove', rel),
    /** UTF-8 text file in the store (undefined when missing); writes are atomic. */
    readText: (rel: string): Promise<string | undefined> => ipcRenderer.invoke('files:readText', rel),
    writeText: (rel: string, text: string): Promise<void> => ipcRenderer.invoke('files:writeText', rel, text),
    onProgress: (listener: (jobId: string, received: number, total: number) => void): (() => void) => {
      const handler = (_e: unknown, jobId: string, received: number, total: number) => listener(jobId, received, total)
      ipcRenderer.on('files:progress', handler)
      return () => ipcRenderer.removeListener('files:progress', handler)
    }
  },
  /** safeStorage-encrypted app secrets (Keychain equivalent); set with no value deletes. */
  secrets: {
    get: (key: string): Promise<string | undefined> => ipcRenderer.invoke('secrets:get', key),
    set: (key: string, value?: string): Promise<void> => ipcRenderer.invoke('secrets:set', key, value)
  },
  appVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  log: (level: 'INFO' | 'ERROR', category: string, message: string) => ipcRenderer.send('log', level, category, message),
  platform: process.platform
}

export type KnightAPI = typeof api
contextBridge.exposeInMainWorld('km', api)
