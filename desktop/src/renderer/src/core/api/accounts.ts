export interface ServerAccount {
  id: string
  name: string
  username: string
  /** Ordered by preference: LAN first, then Tailscale / public. */
  addresses: string[]
  createdAt: string
  lastSyncAt?: string
}

export const accountStore = {
  list: (): Promise<{ accounts: ServerAccount[]; activeId?: string }> => window.km.accounts.list(),
  save: (account: ServerAccount, password?: string) => window.km.accounts.save(account, password),
  setActive: (id?: string) => window.km.accounts.setActive(id),
  password: (id: string) => window.km.accounts.password(id),
  remove: (id: string) => window.km.accounts.remove(id)
}

/** "192.168.1.5:4533" → "http://192.168.1.5:4533" */
export function normalizeAddress(raw: string): string | undefined {
  let s = raw.trim()
  if (!s) return undefined
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  try {
    const u = new URL(s)
    return (u.origin + u.pathname).replace(/\/+$/, '')
  } catch {
    return undefined
  }
}
