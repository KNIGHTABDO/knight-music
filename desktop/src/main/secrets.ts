import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { decrypt, encrypt } from './accounts'
import { log } from './log'

/** App-wide secrets (e.g. the Hermes API key), encrypted with safeStorage like account passwords. */
const path = () => join(app.getPath('userData'), 'secrets.json')

function load(): Record<string, string> {
  if (!existsSync(path())) return {}
  try {
    return JSON.parse(readFileSync(path(), 'utf8')) as Record<string, string>
  } catch (e) {
    log.error(`secrets.json unreadable: ${String(e)}`)
    return {}
  }
}

export const secrets = {
  get(key: string): string | undefined {
    const value = load()[key]
    return value === undefined ? undefined : decrypt(value)
  },
  set(key: string, value?: string): void {
    const store = load()
    if (value) store[key] = encrypt(value)
    else delete store[key]
    writeFileSync(path(), JSON.stringify(store, null, 2), { mode: 0o600 })
  }
}
