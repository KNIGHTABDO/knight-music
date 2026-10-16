import { create } from 'zustand'
import { useApp } from '@/app/appModel'
import type { Song } from '../api/models'
import { db } from '../library/db'
import { log } from '../support/log'
import { settings } from '../support/settings'
import { errorMessage } from '../support/toasts'

export type DownloadState = 'queued' | 'downloading' | 'done' | 'failed'

export interface DownloadStatus {
  songId: string
  state: DownloadState
  progress: number
  bytes: number
  relativePath?: string
  errorMessage?: string
}

interface DownloadRow {
  songId: string
  state: string
  progress: number | null
  bytes: number | null
  relativePath: string | null
  addedAt: string | null
  errorMessage: string | null
}

interface DownloadStore {
  statuses: Record<string, DownloadStatus>
}

export const useDownloadStore = create<DownloadStore>(() => ({
  statuses: {}
}))

/** In-memory map songId -> relativePath for instant, synchronous localFileURL() resolution. */
const completedPaths = new Map<string, string>()

/** km-file:// URL of a downloaded song, or undefined (synchronous: backed by an in-memory index). */
export function localFileURL(songId: string): string | undefined {
  const rel = completedPaths.get(songId)
  if (!rel) return undefined
  return `km-file://${rel}`
}

/** Hook to observe a single song's download state reactively. */
export function useDownloadState(songId: string): DownloadStatus | undefined {
  return useDownloadStore((s) => s.statuses[songId])
}

const downloadQueue: string[] = []
const activeJobs = new Map<string, { cancel: () => void }>()
const MAX_CONCURRENT = 2
let isPumping = false

function updateStoreStatus(songId: string, status: DownloadStatus): void {
  useDownloadStore.setState((s) => ({
    statuses: { ...s.statuses, [songId]: status }
  }))
}

function removeStoreStatus(songId: string): void {
  useDownloadStore.setState((s) => {
    const next = { ...s.statuses }
    delete next[songId]
    return { statuses: next }
  })
}

async function pumpQueue(): Promise<void> {
  if (isPumping) return
  isPumping = true
  try {
    const client = useApp.getState().client
    if (!client || useApp.getState().offline) {
      return
    }

    while (activeJobs.size < MAX_CONCURRENT && downloadQueue.length > 0) {
      const songId = downloadQueue.shift()
      if (!songId) break

      const currentStatus = useDownloadStore.getState().statuses[songId]
      if (currentStatus?.state === 'done') continue

      // Look up song from DB to determine file extension
      const song = await db.get<Song>('SELECT * FROM song WHERE id = ?', [songId])
      const s = settings()
      const ext = s.downloadMaxBitRate > 0 ? s.downloadFormat || 'mp3' : song?.suffix || 'mp3'
      const rel = `downloads/${songId}.${ext}`
      const url =
        s.downloadMaxBitRate > 0
          ? client.streamURL(songId, s.downloadMaxBitRate, s.downloadFormat || ext)
          : client.downloadURL(songId)

      const status: DownloadStatus = {
        songId,
        state: 'downloading',
        progress: 0,
        bytes: 0,
        relativePath: rel
      }
      updateStoreStatus(songId, status)

      await db.write(
        [
          {
            sql: `INSERT INTO download (songId, state, progress, bytes, relativePath, addedAt, errorMessage)
                  VALUES (?, 'downloading', 0, 0, ?, ?, NULL)
                  ON CONFLICT(songId) DO UPDATE SET
                    state = 'downloading',
                    progress = 0,
                    relativePath = excluded.relativePath,
                    errorMessage = NULL`,
            params: [songId, rel, new Date().toISOString()]
          }
        ],
        ['download']
      )

      const jobId = songId
      activeJobs.set(songId, {
        cancel: () => window.km.files.cancel(jobId)
      })

      // Launch async download job
      void (async () => {
        try {
          const bytes = await window.km.files.download(url, rel, jobId)
          completedPaths.set(songId, rel)
          updateStoreStatus(songId, {
            songId,
            state: 'done',
            progress: 1,
            bytes,
            relativePath: rel
          })

          await db.write(
            [
              {
                sql: `UPDATE download SET state = 'done', progress = 1, bytes = ?, relativePath = ?, errorMessage = NULL WHERE songId = ?`,
                params: [bytes, rel, songId]
              }
            ],
            ['download']
          )
        } catch (e) {
          const isCancelled = !activeJobs.has(songId)
          if (!isCancelled) {
            const msg = errorMessage(e)
            log.error(`Download failed for ${songId}: ${msg}`, 'downloads')
            updateStoreStatus(songId, {
              songId,
              state: 'failed',
              progress: 0,
              bytes: 0,
              errorMessage: msg
            })
            await db.write(
              [
                {
                  sql: `UPDATE download SET state = 'failed', errorMessage = ? WHERE songId = ?`,
                  params: [msg, songId]
                }
              ],
              ['download']
            )
          }
        } finally {
          activeJobs.delete(songId)
          void pumpQueue()
        }
      })()
    }
  } finally {
    isPumping = false
  }
}

let progressListenerRegistered = false
function ensureProgressListener(): void {
  if (progressListenerRegistered || typeof window === 'undefined' || !window.km?.files?.onProgress) return
  progressListenerRegistered = true
  window.km.files.onProgress((jobId, received, total) => {
    const current = useDownloadStore.getState().statuses[jobId]
    if (!current || current.state !== 'downloading') return
    const progress = total > 0 ? Math.min(1, received / total) : 0
    updateStoreStatus(jobId, {
      ...current,
      progress,
      bytes: received
    })
  })
}

/** Load downloads from DB on startup, re-index completed files, and resume queued ones. */
export async function loadDownloadsFromDb(): Promise<void> {
  ensureProgressListener()
  try {
    const rows = await db.all<DownloadRow>('SELECT * FROM download')
    const statuses: Record<string, DownloadStatus> = {}
    completedPaths.clear()
    downloadQueue.length = 0

    for (const row of rows) {
      const state = (row.state as DownloadState) || 'failed'
      const status: DownloadStatus = {
        songId: row.songId,
        state,
        progress: row.progress ?? (state === 'done' ? 1 : 0),
        bytes: row.bytes ?? 0,
        relativePath: row.relativePath ?? undefined,
        errorMessage: row.errorMessage ?? undefined
      }
      statuses[row.songId] = status

      if (state === 'done' && row.relativePath) {
        completedPaths.set(row.songId, row.relativePath)
      } else if (state === 'queued' || state === 'downloading') {
        // Reset downloading to queued on startup and resume
        statuses[row.songId] = { ...status, state: 'queued', progress: 0 }
        downloadQueue.push(row.songId)
      }
    }

    useDownloadStore.setState({ statuses })
    void pumpQueue()
  } catch (e) {
    log.error(`loadDownloadsFromDb: ${errorMessage(e)}`, 'downloads')
  }
}

// React to account switch and connection updates
useApp.subscribe((state, prev) => {
  if (state.account?.id && state.account.id !== prev?.account?.id) {
    void loadDownloadsFromDb()
  } else if (!state.offline && prev?.offline && state.client) {
    void pumpQueue()
  }
})

export const downloads = {
  async download(songs: Song[]): Promise<void> {
    ensureProgressListener()
    const statements = []
    const toQueue: string[] = []
    const now = new Date().toISOString()

    for (const song of songs) {
      const current = useDownloadStore.getState().statuses[song.id]
      if (current?.state === 'done') continue
      if (current?.state === 'queued' || current?.state === 'downloading') continue

      updateStoreStatus(song.id, {
        songId: song.id,
        state: 'queued',
        progress: 0,
        bytes: 0
      })
      toQueue.push(song.id)
      statements.push({
        sql: `INSERT INTO download (songId, state, progress, bytes, addedAt, errorMessage)
              VALUES (?, 'queued', 0, 0, ?, NULL)
              ON CONFLICT(songId) DO UPDATE SET state = 'queued', errorMessage = NULL`,
        params: [song.id, now]
      })
    }

    if (statements.length > 0) {
      await db.write(statements, ['download'])
      downloadQueue.push(...toQueue)
      void pumpQueue()
    }
  },

  async remove(songIds: string[]): Promise<void> {
    if (songIds.length === 0) return
    const statements = []

    for (const id of songIds) {
      const active = activeJobs.get(id)
      if (active) {
        active.cancel()
        activeJobs.delete(id)
      }
      const qIdx = downloadQueue.indexOf(id)
      if (qIdx !== -1) {
        downloadQueue.splice(qIdx, 1)
      }

      const rel = completedPaths.get(id) || useDownloadStore.getState().statuses[id]?.relativePath
      completedPaths.delete(id)
      if (rel) {
        void window.km.files.remove(rel).catch(() => {})
      }
      removeStoreStatus(id)
      statements.push({ sql: 'DELETE FROM download WHERE songId = ?', params: [id] })
    }

    if (statements.length > 0) {
      await db.write(statements, ['download'])
    }
    void pumpQueue()
  },

  async removeAll(): Promise<void> {
    for (const [, job] of activeJobs) {
      job.cancel()
    }
    activeJobs.clear()
    downloadQueue.length = 0

    const allStatuses = Object.values(useDownloadStore.getState().statuses)
    for (const item of allStatuses) {
      const rel = completedPaths.get(item.songId) || item.relativePath
      if (rel) {
        void window.km.files.remove(rel).catch(() => {})
      }
    }

    completedPaths.clear()
    useDownloadStore.setState({ statuses: {} })
    await db.write([{ sql: 'DELETE FROM download' }], ['download'])
  },

  totalBytes(): number {
    const statuses = useDownloadStore.getState().statuses
    let total = 0
    for (const id in statuses) {
      const s = statuses[id]
      if (s.state === 'done') {
        total += s.bytes
      }
    }
    return total
  },

  async downloadAlbum(albumId: string): Promise<void> {
    const songs = await db.all<Song>(
      'SELECT * FROM song WHERE albumId = ? ORDER BY discNumber ASC, track ASC',
      [albumId]
    )
    if (songs.length > 0) {
      await downloads.download(songs)
    }
  },

  async downloadPlaylist(playlistId: string): Promise<void> {
    const songs = await db.all<Song>(
      `SELECT song.* FROM song
       JOIN playlistEntry ON playlistEntry.songId = song.id
       WHERE playlistEntry.playlistId = ?
       ORDER BY playlistEntry.position ASC`,
      [playlistId]
    )
    if (songs.length > 0) {
      await downloads.download(songs)
    }
  },

  async cancel(songIds: string[]): Promise<void> {
    await downloads.remove(songIds)
  },

  async retryFailed(): Promise<void> {
    const statuses = useDownloadStore.getState().statuses
    const failedIds = Object.values(statuses)
      .filter((s) => s.state === 'failed')
      .map((s) => s.songId)

    if (failedIds.length === 0) return
    const songs = await db.all<Song>(
      `SELECT * FROM song WHERE id IN (${failedIds.map(() => '?').join(',')})`,
      failedIds
    )
    if (songs.length > 0) {
      await downloads.download(songs)
    }
  }
}
