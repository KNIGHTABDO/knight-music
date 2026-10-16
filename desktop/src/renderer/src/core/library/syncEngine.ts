import { create } from 'zustand'
import type { Album, Playlist, Song } from '../api/models'
import { SubsonicError, type SubsonicClient } from '../api/subsonic'
import { log } from '../support/log'
import { db } from './db'

export const HOME_KINDS = ['newest', 'recent', 'frequent', 'random', 'starred'] as const
export type HomeKind = (typeof HOME_KINDS)[number]

const PAGE_SIZE = 500

interface SyncStatusState {
  isSyncing: boolean
  isInitial: boolean
  phase: string
  fraction: number
  lastError?: string
  lastCompletedAt?: number
}

/** Port of SyncStatus.swift: drives the sidebar progress and the Settings sync row. */
export const useSyncStatus = create<SyncStatusState>(() => ({ isSyncing: false, isInitial: false, phase: '', fraction: 0 }))
const status = {
  begin: (phase: string, initial: boolean) => useSyncStatus.setState({ isSyncing: true, isInitial: initial, phase, fraction: 0, lastError: undefined }),
  update: (phase: string, fraction: number) => useSyncStatus.setState({ phase, fraction }),
  finish: (error: string | undefined, completedAt?: number) =>
    useSyncStatus.setState((s) => ({ isSyncing: false, lastError: error, lastCompletedAt: completedAt ?? s.lastCompletedAt }))
}

/**
 * Port of SyncEngine.swift: mirrors the server library into SQLite. Writes only changed rows
 * (upsert with IS NOT comparisons) so live queries stay quiet when nothing changed.
 */
export class SyncEngine {
  private inflight?: Promise<boolean>
  private cancelled = false
  private softErrors: string[] = []

  constructor(private client: SubsonicClient) {}

  setClient(client: SubsonicClient): void {
    this.client = client
  }

  cancel(): void {
    this.cancelled = true
  }

  sync(force = false): Promise<boolean> {
    if (!this.inflight) {
      this.cancelled = false
      this.inflight = this.run(force).finally(() => (this.inflight = undefined))
    }
    return this.inflight
  }

  async refreshHomeLists(): Promise<void> {
    await this.syncHomeLists()
  }

  async refreshPlaylist(id: string): Promise<void> {
    const [playlist, songs] = await this.client.getPlaylist(id)
    await storePlaylist(playlist, songs)
  }

  private checkCancelled(): void {
    if (this.cancelled) throw new SubsonicError('cancelled', 'cancelled')
  }

  private async run(force: boolean): Promise<boolean> {
    this.softErrors = []
    const started = Date.now()
    const songCount = (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM song'))?.n ?? 0
    const isInitial = songCount === 0
    status.begin(isInitial ? 'Connecting…' : 'Checking for changes…', isInitial)
    log.info(`sync started (force=${force}, initial=${isInitial})`, 'sync')
    try {
      const scan = await this.client.getScanStatus()
      const scanToken = scan.lastScan ?? 'none'
      const storedScan = await db.state('lastScan')
      const lastLibrarySync = Number((await db.state('lastLibrarySync')) ?? 0)
      const lastFull = Number((await db.state('lastFullLibrarySync')) ?? 0)
      const now = () => String(Date.now() / 1000)
      const fullDue = Date.now() / 1000 - lastFull > 24 * 3600
      let scanChanged = storedScan !== scanToken
      if (!scan.lastScan && Date.now() / 1000 - lastLibrarySync > 6 * 3600) scanChanged = true

      let libraryPassRan = false
      if (force || isInitial || fullDue || scanChanged) {
        await this.syncLibrary()
        await db.setState('lastScan', scanToken)
        await db.setState('lastLibrarySync', now())
        await db.setState('lastFullLibrarySync', now())
        libraryPassRan = true
      } else {
        log.info('library unchanged since last scan', 'sync')
      }
      await this.syncCheap(libraryPassRan ? 0.9 : 0.1)
    } catch (e) {
      if (e instanceof SubsonicError && e.kind === 'cancelled') {
        status.finish(undefined)
        return false
      }
      const message = e instanceof Error ? e.message : String(e)
      log.error(`sync failed: ${message}`, 'sync')
      status.finish(message)
      return false
    }
    await db.setState('lastSyncAt', String(Date.now() / 1000))
    status.finish(this.softErrors[0], Date.now())
    log.info(`sync finished in ${((Date.now() - started) / 1000).toFixed(1)}s`, 'sync')
    return true
  }

  private async syncLibrary(): Promise<void> {
    status.update('Syncing artists…', 0.02)
    const artists = await this.client.getArtists()
    await db.upsert('artist', artists, ['id'], artists.length > 0)
    const expectedAlbums = artists.reduce((n, a) => n + (a.albumCount ?? 0), 0)

    status.update('Syncing albums…', 0.06)
    const albums: Album[] = []
    let expectedSongs = 0
    await this.paged(
      (offset) => this.client.getAlbumList2('alphabeticalByName', PAGE_SIZE, offset),
      async (page) => {
        await db.upsert('album', page)
        albums.push(...page)
        expectedSongs += page.reduce((n, a) => n + (a.songCount ?? 0), 0)
        const p = expectedAlbums > 0 ? albums.length / Math.max(expectedAlbums, albums.length) : 0.5
        status.update(`Syncing albums… ${albums.length}`, 0.06 + 0.24 * p)
      }
    )
    if (guardSweep(albums.length, expectedAlbums, 0.9, 'albums')) await db.upsert('album', albums, ['id'], true)

    status.update('Syncing songs…', 0.3)
    const songs: Song[] = []
    await this.paged(
      async (offset) => (await this.client.search3('', { artistCount: 0, albumCount: 0, songCount: PAGE_SIZE, songOffset: offset })).song,
      async (page) => {
        await db.upsert('song', page)
        songs.push(...page)
        const p = expectedSongs > 0 ? songs.length / Math.max(expectedSongs, songs.length) : 0.5
        status.update(`Syncing songs… ${songs.length}`, 0.3 + 0.6 * p)
      }
    )
    if (guardSweep(songs.length, expectedSongs, 0.98, 'songs')) await db.upsert('song', songs, ['id'], true)
    log.info(`library: ${artists.length} artists, ${albums.length} albums, ${songs.length} songs`, 'sync')
  }

  /** Fetches pages a few at a time and hands them over in order. */
  private async paged<T>(fetch: (offset: number) => Promise<T[]>, handle: (page: T[]) => Promise<void>, concurrency = 3): Promise<void> {
    let offset = 0
    for (;;) {
      this.checkCancelled()
      const pages = await Promise.all(Array.from({ length: concurrency }, (_, i) => fetch(offset + i * PAGE_SIZE)))
      for (const page of pages) {
        if (page.length === 0) return
        await handle(page)
        if (page.length < PAGE_SIZE) return
      }
      offset += concurrency * PAGE_SIZE
    }
  }

  private async syncCheap(start: number): Promise<void> {
    status.update('Updating playlists…', start)
    await this.soft('playlists', () => this.syncPlaylists())
    status.update('Updating favorites…', start + (1 - start) * 0.4)
    await this.soft('starred', () => this.syncStarred())
    status.update('Updating genres…', start + (1 - start) * 0.6)
    await this.soft('genres', async () => {
      const genres = (await this.client.getGenres()).filter((g) => g.value)
      await db.upsert('genre', genres, ['value'], true)
    })
    await this.soft('radio', async () => {
      const stations = await this.client.getInternetRadioStations()
      await db.upsert('radioStation', stations, ['id'], true)
    })
    status.update('Updating home…', start + (1 - start) * 0.8)
    await this.soft('home', () => this.syncHomeLists())
  }

  /** A failing step (other than a transport error) is logged and surfaced but doesn't abort the others. */
  private async soft(name: string, body: () => Promise<void>): Promise<void> {
    try {
      await body()
    } catch (e) {
      if (e instanceof SubsonicError && (e.kind === 'transport' || e.kind === 'cancelled')) throw e
      const message = e instanceof Error ? e.message : String(e)
      log.error(`${name} sync failed: ${message}`, 'sync')
      this.softErrors.push(`${name}: ${message}`)
    }
  }

  private async syncPlaylists(): Promise<void> {
    const remote = await this.client.getPlaylists()
    const local = new Map((await db.all<Playlist>('SELECT * FROM playlist')).map((p) => [p.id, p]))
    const counts = new Map(
      (await db.all<{ playlistId: string; n: number }>('SELECT playlistId, COUNT(*) AS n FROM playlistEntry GROUP BY playlistId')).map((r) => [r.playlistId, r.n])
    )
    await db.upsert('playlist', remote, ['id'], true)
    await db.write([{ sql: 'DELETE FROM playlistEntry WHERE playlistId NOT IN (SELECT id FROM playlist)' }], ['playlistEntry'])
    const stale = remote.filter((p) => {
      const l = local.get(p.id)
      return !l || l.changed !== p.changed || l.songCount !== p.songCount || (counts.get(p.id) ?? 0) !== (p.songCount ?? 0)
    })
    for (let i = 0; i < stale.length; i += 4) {
      this.checkCancelled()
      const results = await Promise.all(stale.slice(i, i + 4).map((p) => this.client.getPlaylist(p.id)))
      for (const [playlist, songs] of results) await storePlaylist(playlist, songs)
    }
    log.info(`playlists: ${remote.length} (refreshed ${stale.length})`, 'sync')
  }

  private async syncStarred(): Promise<void> {
    const items = await this.client.getStarred2()
    await db.upsert('artist', items.artist)
    await db.upsert('album', items.album)
    await db.upsert('song', items.song)
    const clear = (table: string, ids: string[]) => ({
      sql: `UPDATE ${table} SET starred = NULL WHERE starred IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?))`,
      params: [JSON.stringify(ids)]
    })
    await db.write(
      [clear('artist', items.artist.map((a) => a.id)), clear('album', items.album.map((a) => a.id)), clear('song', items.song.map((s) => s.id))],
      ['artist', 'album', 'song']
    )
  }

  private async syncHomeLists(): Promise<void> {
    const lists = await Promise.all(HOME_KINDS.map(async (kind) => [kind, await this.client.getAlbumList2(kind, kind === 'starred' ? 60 : 40)] as const))
    for (const [kind, albums] of lists) await storeHomeList(kind, albums)
  }
}

function guardSweep(seen: number, expected: number, ratio: number, what: string): boolean {
  if (expected === 0) return seen > 0
  if (seen >= expected * ratio) return true
  log.error(`skipping sweep of ${what}: saw ${seen} of ~${expected}`, 'sync')
  return false
}

export async function storePlaylist(playlist: Playlist, songs: Song[]): Promise<void> {
  await db.upsert('playlist', [playlist])
  await db.upsert('song', songs)
  const existing = await db.all<{ songId: string }>('SELECT songId FROM playlistEntry WHERE playlistId = ? ORDER BY position', [playlist.id])
  if (existing.map((r) => r.songId).join() === songs.map((s) => s.id).join()) return
  await db.write(
    [
      { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlist.id] },
      ...songs.map((s, i) => ({ sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)', params: [playlist.id, i, s.id] }))
    ],
    ['playlistEntry']
  )
}

export async function storeHomeList(kind: HomeKind, albums: Album[]): Promise<void> {
  await db.upsert('album', albums)
  const existing = await db.all<{ albumId: string }>('SELECT albumId FROM homeList WHERE kind = ? ORDER BY position', [kind])
  if (existing.map((r) => r.albumId).join() === albums.map((a) => a.id).join()) return
  await db.write(
    [
      { sql: 'DELETE FROM homeList WHERE kind = ?', params: [kind] },
      ...albums.map((a, i) => ({ sql: 'INSERT INTO homeList(kind, position, albumId) VALUES (?, ?, ?)', params: [kind, i, a.id] }))
    ],
    ['homeList']
  )
}
