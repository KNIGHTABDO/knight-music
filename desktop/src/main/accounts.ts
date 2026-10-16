import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { deleteAccountFiles } from './db'
import { log } from './log'

/** Mirrors ServerAccount.swift. Addresses are ordered by preference (LAN first, then Tailscale/public). */
export interface ServerAccount {
  id: string
  name: string
  username: string
  addresses: string[]
  createdAt: string
  lastSyncAt?: string
}

interface StoreFile {
  accounts: ServerAccount[]
  activeId?: string
  /** base64 of safeStorage-encrypted passwords, keyed by account id (the Keychain equivalent). */
  secrets: Record<string, string>
}

const path = () => join(app.getPath('userData'), 'accounts.json')

function load(): StoreFile {
  if (!existsSync(path())) return { accounts: [], secrets: {} }
  try {
    return JSON.parse(readFileSync(path(), 'utf8')) as StoreFile
  } catch (e) {
    log.error(`accounts.json unreadable: ${String(e)}`)
    return { accounts: [], secrets: {} }
  }
}

function save(store: StoreFile): void {
  writeFileSync(path(), JSON.stringify(store, null, 2), { mode: 0o600 })
}

export function encrypt(password: string): string {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(password).toString('base64')
  log.error('safeStorage unavailable: password stored obfuscated only (no keyring running)')
  return 'b64:' + Buffer.from(password, 'utf8').toString('base64')
}

export function decrypt(secret: string): string {
  const [kind, data] = [secret.slice(0, 4), secret.slice(4)]
  if (kind === 'enc:') return safeStorage.decryptString(Buffer.from(data, 'base64'))
  return Buffer.from(data, 'base64').toString('utf8')
}

export const accounts = {
  list(): { accounts: ServerAccount[]; activeId?: string } {
    const s = load()
    return { accounts: s.accounts, activeId: s.activeId }
  },
  save(account: ServerAccount, password?: string): void {
    const s = load()
    const i = s.accounts.findIndex((a) => a.id === account.id)
    if (i >= 0) s.accounts[i] = account
    else s.accounts.push(account)
    if (password !== undefined) s.secrets[account.id] = encrypt(password)
    if (!s.activeId) s.activeId = account.id
    save(s)
  },
  setActive(id: string | undefined): void {
    const s = load()
    s.activeId = id
    save(s)
  },
  password(id: string): string | undefined {
    const secret = load().secrets[id]
    if (!secret) return undefined
    try {
      return decrypt(secret)
    } catch (e) {
      log.error(`password decrypt failed for ${id}: ${String(e)}`)
      return undefined
    }
  },
  remove(id: string): void {
    const s = load()
    s.accounts = s.accounts.filter((a) => a.id !== id)
    delete s.secrets[id]
    if (s.activeId === id) s.activeId = s.accounts[0]?.id
    save(s)
    deleteAccountFiles(id)
  }
}
