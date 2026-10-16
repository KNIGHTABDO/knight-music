import { create } from 'zustand'
import { accountStore, type ServerAccount } from '@/core/api/accounts'
import { cachedAddress, resolveAddress } from '@/core/api/addressResolver'
import { SubsonicClient } from '@/core/api/subsonic'
import { invalidateAllQueries } from '@/core/library/db'
import { SyncEngine } from '@/core/library/syncEngine'
import { log } from '@/core/support/log'
import { errorMessage, toast } from '@/core/support/toasts'

type Phase = 'loading' | 'login' | 'ready'

interface AppState {
  phase: Phase
  accounts: ServerAccount[]
  account?: ServerAccount
  /** The client for the active account/address (undefined when logged out or no address answered yet). */
  client?: SubsonicClient
  address?: string
  offline: boolean
}

/** Root model (port of AppModel.swift): owns accounts, the active client and the sync engine. */
export const useApp = create<AppState>(() => ({ phase: 'loading', accounts: [], offline: false }))

let syncEngine: SyncEngine | undefined
export const getSyncEngine = () => syncEngine

function makeClient(account: ServerAccount, address: string, password: string): SubsonicClient {
  return new SubsonicClient(address, account.username, password, {
    onTransportError: () => void reresolve()
  })
}

async function activate(account: ServerAccount): Promise<void> {
  const password = await accountStore.password(account.id)
  if (password === undefined) {
    toast(`Password for ${account.name} is missing. Please sign in again.`, 'error')
    useApp.setState({ phase: 'login' })
    return
  }
  await window.km.db.open(account.id)
  invalidateAllQueries()
  // Offline-first: show the local mirror immediately using the last known address, then resolve.
  const cached = cachedAddress(account.id) ?? account.addresses[0]
  const client = makeClient(account, cached, password)
  syncEngine = new SyncEngine(client)
  useApp.setState({ phase: 'ready', account, client, address: cached })
  const resolved = await resolveAddress(account, password)
  if (!resolved) {
    useApp.setState({ offline: true })
    toast('Server unreachable: showing your offline library.', 'error')
    return
  }
  const live = makeClient(account, resolved, password)
  syncEngine.setClient(live)
  useApp.setState({ client: live, address: resolved, offline: false })
  void live.getOpenSubsonicExtensions().catch((e) => log.error(`extensions: ${errorMessage(e)}`, 'api'))
  startPeriodicSync()
  void syncNow()
}

let syncInterval: ReturnType<typeof setInterval> | undefined

function startPeriodicSync(): void {
  if (syncInterval) clearInterval(syncInterval)
  syncInterval = setInterval(() => {
    if (!useApp.getState().offline && useApp.getState().phase === 'ready') {
      void syncNow()
    }
  }, 15 * 60 * 1000)
}

function stopPeriodicSync(): void {
  if (syncInterval) {
    clearInterval(syncInterval)
    syncInterval = undefined
  }
}

let reresolving = false
async function reresolve(): Promise<void> {
  const { account } = useApp.getState()
  if (!account || reresolving) return
  reresolving = true
  try {
    const password = await accountStore.password(account.id)
    if (!password) return
    const resolved = await resolveAddress(account, password)
    if (resolved) {
      if (resolved !== useApp.getState().address) {
        const client = makeClient(account, resolved, password)
        syncEngine?.setClient(client)
        useApp.setState({ client, address: resolved, offline: false })
      } else {
        useApp.setState({ offline: false })
      }
      void syncNow()
    } else {
      useApp.setState({ offline: true })
    }
  } finally {
    reresolving = false
  }
}

export async function syncNow(force = false): Promise<void> {
  if (!syncEngine || useApp.getState().offline) return
  const ok = await syncEngine.sync(force)
  const { account } = useApp.getState()
  if (ok && account) {
    const updated = { ...account, lastSyncAt: new Date().toISOString() }
    await accountStore.save(updated)
    useApp.setState({ account: updated })
  }
}

export async function boot(): Promise<void> {
  const { accounts, activeId } = await accountStore.list()
  const account = accounts.find((a) => a.id === activeId) ?? accounts[0]
  useApp.setState({ accounts })
  if (!account) {
    useApp.setState({ phase: 'login' })
    return
  }
  await activate(account)
  window.addEventListener('online', () => void reresolve().then(() => syncNow()))
  window.addEventListener('offline', () => useApp.setState({ offline: true }))
}

export async function signIn(account: ServerAccount, password: string): Promise<void> {
  await accountStore.save(account, password)
  await accountStore.setActive(account.id)
  const { accounts } = await accountStore.list()
  useApp.setState({ accounts })
  await activate(account)
}

export async function switchAccount(id: string): Promise<void> {
  const account = useApp.getState().accounts.find((a) => a.id === id)
  if (!account) return
  stopPeriodicSync()
  syncEngine?.cancel()
  await accountStore.setActive(id)
  await activate(account)
}

export async function signOut(): Promise<void> {
  const { account } = useApp.getState()
  if (!account) return
  stopPeriodicSync()
  syncEngine?.cancel()
  syncEngine = undefined
  await accountStore.remove(account.id)
  const { accounts, activeId } = await accountStore.list()
  useApp.setState({ accounts, account: undefined, client: undefined, address: undefined })
  const next = accounts.find((a) => a.id === activeId)
  if (next) await activate(next)
  else useApp.setState({ phase: 'login' })
}
