import { useEffect, useRef, useState } from 'react'

type Param = string | number | null
export type Statement = { sql: string; params?: Param[] }

/** Thin wrapper over the main-process SQLite (one file per account, same schema as iOS). */
export const db = {
  all: <T>(sql: string, params: Param[] = []) => window.km.db.all<T>(sql, params),
  get: <T>(sql: string, params: Param[] = []) => window.km.db.get<T>(sql, params),
  write: (statements: Statement[], tables: string[]) => window.km.db.write(statements, tables),
  upsert: (table: string, rows: object[], key: string[] = ['id'], sweep = false, sweepWhere?: Statement) =>
    window.km.db.upsert(table, rows, key, sweep, sweepWhere),
  async state(key: string): Promise<string | undefined> {
    const r = await db.get<{ value: string }>('SELECT value FROM syncState WHERE key = ?', [key])
    return r?.value
  },
  setState: (key: string, value: string) =>
    db.write([{ sql: 'INSERT INTO syncState(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', params: [key, value] }], ['syncState'])
}

type Listener = (tables: Set<string>) => void
const listeners = new Set<Listener>()
let subscribed = false
let generation = 0

/** Bumped when the open database changes (account switch) so every live query refetches. */
export function invalidateAllQueries(): void {
  generation++
  for (const l of listeners) l(new Set(['*']))
}

function subscribe(listener: Listener): () => void {
  if (!subscribed) {
    subscribed = true
    window.km.db.onChanged((tables) => {
      const set = new Set(tables)
      for (const l of listeners) l(set)
    })
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function shallowEqualRows(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Live query (port of LiveQuery.swift): runs `fetch` now and again whenever one of `tables` changes.
 * Results that are equal to the previous ones are not re-delivered, so lists don't re-render needlessly.
 * Returns undefined until the first result arrives.
 */
export function useLiveQuery<T>(fetch: () => Promise<T>, tables: string[], deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined)
  const last = useRef<T | undefined>(undefined)
  const fetchRef = useRef(fetch)
  fetchRef.current = fetch

  useEffect(() => {
    let cancelled = false
    let running = false
    let again = false
    const run = async () => {
      if (running) {
        again = true
        return
      }
      running = true
      try {
        do {
          again = false
          const next = await fetchRef.current()
          if (cancelled) return
          if (!shallowEqualRows(next, last.current)) {
            last.current = next
            setValue(next)
          }
        } while (again && !cancelled)
      } catch (e) {
        console.warn('live query failed', e)
      } finally {
        running = false
      }
    }
    void run()
    const watched = new Set(tables)
    const unsubscribe = subscribe((changed) => {
      if (changed.has('*') || [...changed].some((t) => watched.has(t))) void run()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tables.join(','), generation])

  return value
}
