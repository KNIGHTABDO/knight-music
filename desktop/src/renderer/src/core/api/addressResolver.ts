import { SubsonicClient, SubsonicError } from './subsonic'
import type { ServerAccount } from './accounts'
import { log } from '../support/log'

const cacheKey = (id: string) => `resolvedAddress.${id}`

/** Port of AddressResolver.swift: the earliest address (by preference) that answers wins. */
export async function resolveAddress(account: ServerAccount, password: string, timeoutMs = 2500): Promise<string | undefined> {
  const { addresses } = account
  if (addresses.length === 0) return undefined
  const results: (boolean | undefined)[] = addresses.map(() => undefined)
  const winner = await new Promise<string | undefined>((resolve) => {
    const settle = () => {
      for (let j = 0; j < addresses.length; j++) {
        if (results[j] === undefined) return
        if (results[j]) return resolve(addresses[j])
      }
      resolve(undefined)
    }
    addresses.forEach((address, i) => {
      void probe(address, account.username, password, timeoutMs).then((ok) => {
        results[i] = ok
        settle()
      })
    })
  })
  if (winner) {
    localStorage.setItem(cacheKey(account.id), winner)
    log.info(`resolved ${account.name} -> ${winner}`, 'network')
  } else {
    log.error(`no reachable address for ${account.name}`, 'network')
  }
  return winner
}

export function cachedAddress(accountId: string): string | undefined {
  return localStorage.getItem(cacheKey(accountId)) ?? undefined
}

export async function probe(address: string, username: string, password: string, timeoutMs: number): Promise<boolean> {
  try {
    await new SubsonicClient(address, username, password, { timeoutMs, maxAttempts: 1 }).ping()
    return true
  } catch (e) {
    // The server answered (even with an auth error): the address is reachable.
    return e instanceof SubsonicError && e.kind === 'server'
  }
}
