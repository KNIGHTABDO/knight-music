import { create } from 'zustand'
import type { Album, Playlist, Song } from '../api/models'
import { SubsonicError, type SubsonicClient } from '../api/subsonic'
import { log } from '../support/log'
import { errorMessage, toast } from '../support/toasts'
import { db } from './db'
import { isAlbumContentChanged, sameInstant } from './sync/diff'
import { HOME_KINDS, type HomeKind, SyncKey, type SyncStatusState } from './sync/types'

export { HOME_KINDS, type HomeKind }

const PAGE_SIZE = 500

/** Port of SyncStatus.swift: drives the sidebar progress and the Settings sync row. */
export const useSyncStatus = create<SyncStatusState>(() => ({
  isSyncing: false,
  isInitial: false,
  isInitialSync: false,
  phase: '',
  fraction: 0
}))

const status = {
  begin: (phase: string, initial: boolean) =>
    useSyncStatus.setState({
      isSyncing: true,
      isInitial: initial,
      isInitialSync: initial,
      phase,
      fraction: 0,
      lastError: undefined
    }),
  update: (phase?: string, fraction?: number) =>
    useSyncStatus.setState((s) => ({
      phase: phase !== undefined ? phase : s.phase,
      fraction: fraction !== undefined ? Math.max(s.fraction, Math.min(1, fraction)) : s.fraction
    })),
  finish: (error: string | undefined, completedAt?: number) =>
    useSyncStatus.setState((s) => ({
      isSyncing: false,
      isInitial: false,
      isInitialSync: false,
      phase: '',
      fraction: error ? s.fraction : 1,
      lastError: error,
      lastCompletedAt: completedAt ?? s.lastCompletedAt,
      lastSyncAt: completedAt ?? s.lastSyncAt
    })),
  reset: () =>
    useSyncStatus.setState({
      isSyncing: false,
      isInitial: false,
      isInitialSync: false,
      phase: '',
      fraction: 0,
      lastError: undefined,
      lastCompletedAt: undefined,
      lastSyncAt: undefined
    }),
  restore: async () => {
    const raw = await db.state(SyncKey.lastSyncAt)
    const t = raw ? Number(raw) * 1000 : undefined
    if (t && !isNaN(t)) {
      useSyncStatus.setState({ lastCompletedAt: t, lastSyncAt: t })
    }
  }
}

/**
 * Port of SyncEngine.swift: mirrors the server library into SQLite.
 * Supports full and incremental sync, cancellation, batched transactions,
 * and background scheduling.
 */
export class SyncEngine {
  private inflight?: Promise<boolean>
  private cancelled = false
  private softErrors: string[] = []

  constructor(private client: SubsonicClient) {
    void status.restore()
  }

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
    if (this.cancelled) throw new SubsonicError('cancelled', 'Sync cancelled')
  }

  private async run(force: boolean): Promise<boolean> {
    this.softErrors = []
    const started = Date.now()
    const songCountRow = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM song')
    const isInitial = songCountRow ? songCountRow.n === 0 : false
    if (!songCountRow) {
      log.error('failed to determine song count; treating as non-initial sync', 'sync')
    }

    status.begin(isInitial ? 'Connecting…' : 'Checking for changes…', isInitial)
    log.info(`sync started (force=${force}, initial=${isInitial})`, 'sync')

    try {
      this.checkCancelled()
      const scan = await this.client.getScanStatus()
      const scanToken = scan.lastScan ?? 'none'
      const storedScan = await db.state(SyncKey.lastScan)
      const lastLibrarySync = Number((await db.state(SyncKey.lastLibrarySync)) ?? 0)
      const lastFull = Number((await db.state(SyncKey.lastFullLibrarySync)) ?? 0)

      const nowSec = () => String(Date.now() / 1000)
      const isFullDue = !lastFull || Date.now() / 1000 - lastFull > 24 * 3600
      const requiresFullPass = force || isInitial || isFullDue

      let scanChanged = storedScan !== scanToken
      if (!scan.lastScan && lastLibrarySync && Date.now() / 1000 - lastLibrarySync > 6 * 3600) {
        scanChanged = true
      }

      let libraryPassRan = false
      if (requiresFullPass) {
        log.info(
          `running full library pass (force=${force}, initial=${isInitial}, fullDue=${isFullDue})`,
          'sync'
        )
        await this.syncLibrary()
        await db.setState(SyncKey.lastScan, scanToken)
        await db.setState(SyncKey.lastLibrarySync, nowSec())
        await db.setState(SyncKey.lastFullLibrarySync, nowSec())
        libraryPassRan = true
      } else if (scanChanged) {
        log.info(
          `running incremental library pass (scan changed: stored=${storedScan ?? 'nil'} new=${scanToken})`,
          'sync'
        )
        await this.syncLibraryIncremental()
        await db.setState(SyncKey.lastScan, scanToken)
        await db.setState(SyncKey.lastLibrarySync, nowSec())
        libraryPassRan = true
      } else {
        log.info('library unchanged since last scan', 'sync')
      }

      this.checkCancelled()
      await this.syncCheap(libraryPassRan ? 0.9 : 0.1)
    } catch (e) {
      if (e instanceof SubsonicError && e.kind === 'cancelled') {
        log.info('sync cancelled', 'sync')
        status.finish(undefined)
        return false
      }
      const message = errorMessage(e)
      log.error(`sync failed: ${message}`, 'sync')
      status.finish(message)
      toast(message, 'error')
      return false
    }

    const now = Date.now()
    await db.setState(SyncKey.lastSyncAt, String(now / 1000))
    const firstSoftError = this.softErrors[0]
    status.finish(firstSoftError, now)
    if (firstSoftError) {
      toast(firstSoftError, 'error')
    }
    log.info(`sync finished in ${((Date.now() - started) / 1000).toFixed(1)}s`, 'sync')
    return true
  }

  // MARK: - Full Library Pass

  private async syncLibrary(): Promise<void> {
    status.update('Syncing artists…', 0.02)
    const artists = await this.client.getArtists()
    this.checkCancelled()

    for (let i = 0; i < artists.length; i += PAGE_SIZE) {
      this.checkCancelled()
      await db.upsert('artist', artists.slice(i, i + PAGE_SIZE), ['id'])
      if (i + PAGE_SIZE < artists.length) await new Promise((r) => setTimeout(r, 0))
    }

    const removedArtists = await this.sweep('artist', new Set(artists.map((a) => a.id)))
    log.info(`artists: ${artists.length} (removed ${removedArtists})`, 'sync')
    const expectedAlbums = artists.reduce((n, a) => n + (a.albumCount ?? 0), 0)

    status.update('Syncing albums…', 0.06)
    const albumIds = new Set<string>()
    let expectedSongs = 0
    await this.paged(
      PAGE_SIZE,
      3,
      (offset) => this.client.getAlbumList2('alphabeticalByName', PAGE_SIZE, offset),
      async (page) => {
        await db.upsert('album', page, ['id'])
        for (const a of page) albumIds.add(a.id)
        expectedSongs += page.reduce((n, a) => n + (a.songCount ?? 0), 0)
        const p = expectedAlbums > 0 ? albumIds.size / Math.max(expectedAlbums, albumIds.size) : 0.5
        status.update(`Syncing albums… ${albumIds.size}`, 0.06 + 0.24 * p)
        await new Promise((r) => setTimeout(r, 0))
      }
    )

    if (this.guardSweep(albumIds.size, expectedAlbums, 0.9, 'albums')) {
      const removed = await this.sweep('album', albumIds)
      log.info(`albums: ${albumIds.size} (removed ${removed})`, 'sync')
      if (removed > 0) {
        await db.write([{ sql: 'DELETE FROM song WHERE albumId NOT IN (SELECT id FROM album)' }], ['song'])
      }
    }

    status.update('Syncing songs…', 0.3)
    const songIds = new Set<string>()
    await this.paged(
      PAGE_SIZE,
      3,
      async (offset) =>
        (await this.client.search3('', { artistCount: 0, albumCount: 0, songCount: PAGE_SIZE, songOffset: offset }))
          .song,
      async (page) => {
        await db.upsert('song', page, ['id'])
        for (const s of page) songIds.add(s.id)
        const p = expectedSongs > 0 ? songIds.size / Math.max(expectedSongs, songIds.size) : 0.5
        status.update(`Syncing songs… ${songIds.size}`, 0.3 + 0.6 * p)
        await new Promise((r) => setTimeout(r, 0))
      }
    )

    if (this.guardSweep(songIds.size, expectedSongs, 0.98, 'songs')) {
      const removed = await this.sweep('song', songIds)
      log.info(`songs: ${songIds.size} (removed ${removed})`, 'sync')
    }
  }

  // MARK: - Incremental Library Pass

  private async syncLibraryIncremental(): Promise<void> {
    status.update('Syncing artists…', 0.02)
    const artists = await this.client.getArtists()
    this.checkCancelled()

    for (let i = 0; i < artists.length; i += PAGE_SIZE) {
      this.checkCancelled()
      await db.upsert('artist', artists.slice(i, i + PAGE_SIZE), ['id'])
      if (i + PAGE_SIZE < artists.length) await new Promise((r) => setTimeout(r, 0))
    }

    const removedArtists = await this.sweep('artist', new Set(artists.map((a) => a.id)))
    log.info(`artists: ${artists.length} (removed ${removedArtists})`, 'sync')
    const expectedAlbums = artists.reduce((n, a) => n + (a.albumCount ?? 0), 0)

    status.update('Syncing albums…', 0.06)
    const albumIds = new Set<string>()
    const changedAlbums: Album[] = []
    await this.paged(
      PAGE_SIZE,
      3,
      (offset) => this.client.getAlbumList2('alphabeticalByName', PAGE_SIZE, offset),
      async (page) => {
        const ids = page.map((a) => a.id)
        const stored =
          ids.length > 0
            ? await db.all<Album>(`SELECT * FROM album WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
            : []
        const storedById = new Map<string, Album>(stored.map((a) => [a.id, a]))
        const pageChanged = page.filter((a) => isAlbumContentChanged(a, storedById.get(a.id)))
        changedAlbums.push(...pageChanged)

        await db.upsert('album', page, ['id'])
        for (const a of page) albumIds.add(a.id)
        const p = expectedAlbums > 0 ? albumIds.size / Math.max(expectedAlbums, albumIds.size) : 0.5
        status.update(`Syncing albums… ${albumIds.size}`, 0.06 + 0.34 * p)
        await new Promise((r) => setTimeout(r, 0))
      }
    )

    if (this.guardSweep(albumIds.size, expectedAlbums, 0.9, 'albums')) {
      const removed = await this.sweep('album', albumIds)
      log.info(`albums: ${albumIds.size} (removed ${removed})`, 'sync')
      if (removed > 0) {
        await db.write([{ sql: 'DELETE FROM song WHERE albumId NOT IN (SELECT id FROM album)' }], ['song'])
      }
    }

    status.update('Syncing songs…', 0.4)
    if (changedAlbums.length === 0) {
      log.info('incremental: no album content changes (0 songs fetched)', 'sync')
      status.update('Syncing songs… 0', 0.9)
    } else {
      log.info(`incremental: ${changedAlbums.length} content-changed albums, fetching songs…`, 'sync')
      let completedCount = 0
      for (let i = 0; i < changedAlbums.length; i += 4) {
        this.checkCancelled()
        const batch = changedAlbums.slice(i, i + 4)
        const results = await Promise.all(batch.map((album) => this.client.getAlbum(album.id)))
        for (const [album, songs] of results) {
          if (songs.length > 0) {
            for (let s = 0; s < songs.length; s += PAGE_SIZE) {
              await db.upsert('song', songs.slice(s, s + PAGE_SIZE), ['id'])
            }
          }
          if (songs.length === 0) {
            await db.write([{ sql: 'DELETE FROM song WHERE albumId = ?', params: [album.id] }], ['song'])
          } else if (songs.length <= PAGE_SIZE) {
            const q = songs.map(() => '?').join(',')
            await db.write(
              [
                {
                  sql: `DELETE FROM song WHERE albumId = ? AND id NOT IN (${q})`,
                  params: [album.id, ...songs.map((s) => s.id)]
                }
              ],
              ['song']
            )
          } else {
            await this.populateKeepIds(new Set(songs.map((s) => s.id)))
            await db.write(
              [{ sql: 'DELETE FROM song WHERE albumId = ? AND id NOT IN (SELECT id FROM keep_ids)', params: [album.id] }],
              ['song']
            )
          }
        }
        completedCount += batch.length
        const progress = completedCount / changedAlbums.length
        status.update(`Syncing songs… ${completedCount}/${changedAlbums.length}`, 0.4 + 0.5 * progress)
        await new Promise((r) => setTimeout(r, 0))
      }
      log.info(`incremental: refreshed songs for ${changedAlbums.length} albums`, 'sync')
    }
  }

  // MARK: - Sweep & Batch Helpers

  private guardSweep(seen: number, expected: number, ratio = 0.98, what: string): boolean {
    if (expected === 0) return seen > 0
    if (seen >= expected * ratio) return true
    log.error(`skipping sweep of ${what}: saw ${seen} of ~${expected}`, 'sync')
    return false
  }

  private async populateKeepIds(keep: Set<string>): Promise<void> {
    const ids = Array.from(keep)
    await db.write(
      [
        { sql: 'CREATE TEMP TABLE IF NOT EXISTS keep_ids (id TEXT PRIMARY KEY)' },
        { sql: 'DELETE FROM keep_ids' }
      ],
      []
    )

    for (let i = 0; i < ids.length; i += PAGE_SIZE) {
      this.checkCancelled()
      const chunk = ids.slice(i, i + PAGE_SIZE)
      const stmts = chunk.map((id) => ({
        sql: 'INSERT OR IGNORE INTO keep_ids (id) VALUES (?)',
        params: [id]
      }))
      await db.write(stmts, [])
      if (i + PAGE_SIZE < ids.length) {
        await new Promise((r) => setTimeout(r, 0))
      }
    }
  }

  private async sweep(table: string, keep: Set<string>): Promise<number> {
    await this.populateKeepIds(keep)
    return await db.write(
      [{ sql: `DELETE FROM "${table}" WHERE id NOT IN (SELECT id FROM keep_ids)` }],
      [table]
    )
  }

  private async clearStaleStars(table: string, keep: Set<string>): Promise<number> {
    const ids = Array.from(keep)
    if (ids.length <= PAGE_SIZE) {
      if (ids.length === 0) {
        return await db.write(
          [{ sql: `UPDATE "${table}" SET starred = NULL WHERE starred IS NOT NULL` }],
          [table]
        )
      }
      const q = ids.map(() => '?').join(',')
      return await db.write(
        [{ sql: `UPDATE "${table}" SET starred = NULL WHERE starred IS NOT NULL AND id NOT IN (${q})`, params: ids }],
        [table]
      )
    }
    await this.populateKeepIds(keep)
    return await db.write(
      [{ sql: `UPDATE "${table}" SET starred = NULL WHERE starred IS NOT NULL AND id NOT IN (SELECT id FROM keep_ids)` }],
      [table]
    )
  }

  /** Fetches pages concurrently (a few at a time) and hands them over in order. */
  private async paged<T>(
    size: number,
    concurrency: number,
    fetch: (offset: number) => Promise<T[]>,
    handle: (page: T[]) => Promise<void>
  ): Promise<void> {
    let offset = 0
    let finished = false
    while (!finished) {
      this.checkCancelled()
      const offsets = Array.from({ length: concurrency }, (_, i) => offset + i * size)
      const pages = await Promise.all(offsets.map((o) => fetch(o)))
      for (const page of pages) {
        this.checkCancelled()
        if (page.length === 0) {
          finished = true
          break
        }
        await handle(page)
        if (page.length < size) {
          finished = true
          break
        }
      }
      offset += concurrency * size
    }
  }

  // MARK: - Cheap Pass

  private async syncCheap(start: number): Promise<void> {
    status.update('Updating playlists…', start)
    await this.soft('playlists', () => this.syncPlaylists())
    status.update('Updating favorites…', start + (1 - start) * 0.4)
    await this.soft('starred', () => this.syncStarred())
    status.update('Updating genres…', start + (1 - start) * 0.6)
    await this.soft('genres', () => this.syncGenres())
    await this.soft('radio', () => this.syncRadio())
    status.update('Updating home…', start + (1 - start) * 0.8)
    await this.soft('home', () => this.syncHomeLists())
  }

  /** Non-transport failures of one step are logged and surfaced but don't abort the others. */
  private async soft(name: string, body: () => Promise<void>): Promise<void> {
    try {
      this.checkCancelled()
      await body()
    } catch (e) {
      if (e instanceof SubsonicError && (e.kind === 'transport' || e.kind === 'cancelled')) throw e
      const message = errorMessage(e)
      log.error(`${name} sync failed: ${message}`, 'sync')
      this.softErrors.push(`${name}: ${message}`)
    }
  }

  private async syncPlaylists(): Promise<void> {
    const remote = await this.client.getPlaylists()
    const local = new Map<string, Playlist>((await db.all<Playlist>('SELECT * FROM playlist')).map((p) => [p.id, p]))
    const counts = new Map<string, number>(
      (
        await db.all<{ playlistId: string; n: number }>(
          'SELECT playlistId, COUNT(*) AS n FROM playlistEntry GROUP BY playlistId'
        )
      ).map((r) => [r.playlistId, r.n])
    )

    for (let i = 0; i < remote.length; i += PAGE_SIZE) {
      await db.upsert('playlist', remote.slice(i, i + PAGE_SIZE), ['id'])
      if (i + PAGE_SIZE < remote.length) await new Promise((r) => setTimeout(r, 0))
    }

    const removedPlaylists = await this.sweep('playlist', new Set(remote.map((p) => p.id)))
    if (removedPlaylists > 0) {
      await db.write(
        [{ sql: 'DELETE FROM playlistEntry WHERE playlistId NOT IN (SELECT id FROM playlist)' }],
        ['playlistEntry']
      )
    }

    const stale = remote.filter((p) => {
      const l = local.get(p.id)
      return (
        !l ||
        !sameInstant(l.changed, p.changed) ||
        (l.songCount ?? null) !== (p.songCount ?? null) ||
        (counts.get(p.id) ?? 0) !== (p.songCount ?? 0)
      )
    })

    for (let i = 0; i < stale.length; i += 4) {
      this.checkCancelled()
      const results = await Promise.all(stale.slice(i, i + 4).map((p) => this.client.getPlaylist(p.id)))
      for (const [playlist, songs] of results) {
        await storePlaylist(playlist, songs)
      }
      await new Promise((r) => setTimeout(r, 0))
    }
    log.info(`playlists: ${remote.length} (refreshed ${stale.length})`, 'sync')
  }

  private async syncStarred(): Promise<void> {
    const items = await this.client.getStarred2()
    if (items.artist.length > 0) {
      for (let i = 0; i < items.artist.length; i += PAGE_SIZE) {
        await db.upsert('artist', items.artist.slice(i, i + PAGE_SIZE), ['id'])
        if (i + PAGE_SIZE < items.artist.length) await new Promise((r) => setTimeout(r, 0))
      }
    }
    if (items.album.length > 0) {
      for (let i = 0; i < items.album.length; i += PAGE_SIZE) {
        await db.upsert('album', items.album.slice(i, i + PAGE_SIZE), ['id'])
        if (i + PAGE_SIZE < items.album.length) await new Promise((r) => setTimeout(r, 0))
      }
    }
    if (items.song.length > 0) {
      for (let i = 0; i < items.song.length; i += PAGE_SIZE) {
        await db.upsert('song', items.song.slice(i, i + PAGE_SIZE), ['id'])
        if (i + PAGE_SIZE < items.song.length) await new Promise((r) => setTimeout(r, 0))
      }
    }
    await this.clearStaleStars('artist', new Set(items.artist.map((a) => a.id)))
    await this.clearStaleStars('album', new Set(items.album.map((a) => a.id)))
    await this.clearStaleStars('song', new Set(items.song.map((s) => s.id)))
  }

  private async syncGenres(): Promise<void> {
    const genres = await this.client.getGenres()
    const valid = genres.filter((g) => g.value && g.value.trim().length > 0)
    await this.populateKeepIds(new Set(valid.map((g) => g.value)))
    await db.write(
      [{ sql: 'DELETE FROM genre WHERE value NOT IN (SELECT id FROM keep_ids)' }],
      ['genre']
    )
    for (let i = 0; i < valid.length; i += PAGE_SIZE) {
      await db.upsert('genre', valid.slice(i, i + PAGE_SIZE), ['value'])
      if (i + PAGE_SIZE < valid.length) await new Promise((r) => setTimeout(r, 0))
    }
  }

  private async syncRadio(): Promise<void> {
    const stations = await this.client.getInternetRadioStations()
    await this.populateKeepIds(new Set(stations.map((s) => s.id)))
    await db.write(
      [{ sql: 'DELETE FROM radioStation WHERE id NOT IN (SELECT id FROM keep_ids)' }],
      ['radioStation']
    )
    for (let i = 0; i < stations.length; i += PAGE_SIZE) {
      await db.upsert('radioStation', stations.slice(i, i + PAGE_SIZE), ['id'])
      if (i + PAGE_SIZE < stations.length) await new Promise((r) => setTimeout(r, 0))
    }
  }

  private async syncHomeLists(): Promise<void> {
    const lists = await Promise.all(
      HOME_KINDS.map(async (kind) => {
        const albums = await this.client.getAlbumList2(kind, kind === 'starred' ? 60 : 40)
        return [kind, albums] as const
      })
    )
    for (const [kind, albums] of lists) {
      await storeHomeList(kind, albums)
    }
  }
}

export async function storePlaylist(playlist: Playlist, songs: Song[]): Promise<void> {
  await db.upsert('playlist', [playlist], ['id'])
  for (let i = 0; i < songs.length; i += PAGE_SIZE) {
    await db.upsert('song', songs.slice(i, i + PAGE_SIZE), ['id'])
    if (i + PAGE_SIZE < songs.length) await new Promise((r) => setTimeout(r, 0))
  }
  const existing = await db.all<{ songId: string }>(
    'SELECT songId FROM playlistEntry WHERE playlistId = ? ORDER BY position',
    [playlist.id]
  )
  if (existing.map((r) => r.songId).join() === songs.map((s) => s.id).join()) return

  await db.write([{ sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlist.id] }], [])
  for (let i = 0; i < songs.length; i += PAGE_SIZE) {
    const chunk = songs.slice(i, i + PAGE_SIZE)
    const stmts = chunk.map((s, idx) => ({
      sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
      params: [playlist.id, i + idx, s.id]
    }))
    const isLast = i + PAGE_SIZE >= songs.length
    await db.write(stmts, isLast ? ['playlistEntry'] : [])
    if (!isLast) await new Promise((r) => setTimeout(r, 0))
  }
}

export async function storeHomeList(kind: HomeKind, albums: Album[]): Promise<void> {
  for (let i = 0; i < albums.length; i += PAGE_SIZE) {
    await db.upsert('album', albums.slice(i, i + PAGE_SIZE), ['id'])
    if (i + PAGE_SIZE < albums.length) await new Promise((r) => setTimeout(r, 0))
  }
  const existing = await db.all<{ albumId: string }>(
    'SELECT albumId FROM homeList WHERE kind = ? ORDER BY position',
    [kind]
  )
  if (existing.map((r) => r.albumId).join() === albums.map((a) => a.id).join()) return

  await db.write([{ sql: 'DELETE FROM homeList WHERE kind = ?', params: [kind] }], [])
  for (let i = 0; i < albums.length; i += PAGE_SIZE) {
    const chunk = albums.slice(i, i + PAGE_SIZE)
    const stmts = chunk.map((a, idx) => ({
      sql: 'INSERT INTO homeList(kind, position, albumId) VALUES (?, ?, ?)',
      params: [kind, i + idx, a.id]
    }))
    const isLast = i + PAGE_SIZE >= albums.length
    await db.write(stmts, isLast ? ['homeList'] : [])
    if (!isLast) await new Promise((r) => setTimeout(r, 0))
  }
}
