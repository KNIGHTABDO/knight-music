// Stream cache: manages local caching of streamed songs, LRU eviction, and playback transfers tracking.
import { db } from '../library/db'
import { settings } from '../support/settings'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'
import type { Song } from '../api/models'
import { localFileURL } from '../downloads/downloads'
import { useApp } from '@/app/appModel'
import {
  addPlaybackTransfer,
  removePlaybackTransfer,
  setPlaybackTransferUrgent,
  updatePlaybackTransferProgress
} from './transfers'

export interface CachedSongEntry {
  songId: string
  relativePath: string
  bytes: number
  lastAccess: string
  quality?: string | null
}

interface CacheJob {
  songId: string
  title: string
  artist?: string
  suffix: string
  url: string
  quality?: string
  urgent?: boolean
}

class StreamCacheManager {
  private index = new Map<string, CachedSongEntry>()
  private queue: CacheJob[] = []
  private isProcessing = false
  private activeJobId: string | null = null
  private inFlightSongIds = new Set<string>()
  private jobIdToSongId = new Map<string, string>()
  private initialized = false

  constructor() {
    this.setupProgressListener()
  }

  private setupProgressListener(): void {
    if (typeof window !== 'undefined' && window.km?.files?.onProgress) {
      window.km.files.onProgress((jobId, received, total) => {
        const songId = this.jobIdToSongId.get(jobId)
        if (songId) {
          updatePlaybackTransferProgress(songId, received, total)
        }
      })
    }
  }

  async init(): Promise<void> {
    try {
      const rows = await db.all<CachedSongEntry>('SELECT songId, relativePath, bytes, lastAccess, quality FROM cachedSong')
      this.index.clear()
      for (const row of rows) {
        this.index.set(row.songId, row)
      }
      this.initialized = true
    } catch (e) {
      log.error(`Failed to load stream cache index: ${errorMessage(e)}`, 'playback')
    }
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.init()
    }
  }

  contains(songId: string): boolean {
    return this.index.has(songId)
  }

  isLocal(songId: string): boolean {
    return this.contains(songId) || localFileURL(songId) !== undefined
  }

  cachedFileURL(songId: string): string | undefined {
    const entry = this.index.get(songId)
    if (!entry) return undefined

    const now = new Date().toISOString()
    entry.lastAccess = now
    this.index.set(songId, entry)

    // Asynchronously update lastAccess in SQLite
    void db.write(
      [{ sql: 'UPDATE cachedSong SET lastAccess = ? WHERE songId = ?', params: [now, songId] }],
      ['cachedSong']
    ).catch((e) => log.error(`Failed to touch cachedSong lastAccess: ${errorMessage(e)}`, 'playback'))

    return `km-file://${entry.relativePath}`
  }

  getQuality(songId: string): { maxBitRate?: number; format?: string } | undefined {
    const entry = this.index.get(songId)
    if (!entry?.quality || entry.quality === 'raw') return undefined
    const at = entry.quality.indexOf('@')
    if (at === -1) return { format: entry.quality }
    const format = entry.quality.slice(0, at)
    const rate = Number(entry.quality.slice(at + 1))
    return { format, maxBitRate: Number.isFinite(rate) ? rate : undefined }
  }

  /**
   * Caches a song in the background when played.
   */
  maybeCache(song: Song, streamUrl: string, qualityKey?: string): void {
    const limitMB = settings().streamCacheLimitMB
    if (limitMB <= 0) return
    if (this.index.has(song.id) || this.inFlightSongIds.has(song.id)) return

    const suffix = song.suffix || 'mp3'
    const job: CacheJob = {
      songId: song.id,
      title: song.title,
      artist: song.artist ?? undefined,
      suffix,
      url: streamUrl,
      quality: qualityKey,
      urgent: false
    }

    this.inFlightSongIds.add(song.id)
    this.queue.push(job)

    addPlaybackTransfer({
      songId: song.id,
      title: song.title,
      artist: song.artist ?? undefined,
      receivedBytes: 0,
      totalBytes: 0,
      urgent: false
    })

    void this.processQueue()
  }

  /**
   * Prioritizes fetching a song so it is local before AutoMix transition.
   * If urgent = true, marks it urgent in the transfers store and moves to front of queue.
   */
  prioritize(song: Song, url?: string, quality?: string, urgent = true): boolean {
    if (this.isLocal(song.id)) {
      return true
    }

    if (this.inFlightSongIds.has(song.id)) {
      if (urgent) {
        setPlaybackTransferUrgent(song.id, true)
        const qIdx = this.queue.findIndex((j) => j.songId === song.id)
        if (qIdx > 0) {
          const [job] = this.queue.splice(qIdx, 1)
          job.urgent = true
          this.queue.unshift(job)
        }
      }
      return false
    }

    let streamUrl = url
    let qualityKey = quality
    if (!streamUrl) {
      const client = useApp.getState().client
      if (!client) return false
      const s = settings()
      const maxBitRate = s.maxBitRate > 0 ? s.maxBitRate : undefined
      const format = s.format ? s.format : undefined
      qualityKey = maxBitRate ? `${format ?? 'mp3'}@${maxBitRate}` : 'raw'
      streamUrl = client.streamURL(song.id, maxBitRate, format)
    }

    const suffix = song.suffix || 'mp3'
    const job: CacheJob = {
      songId: song.id,
      title: song.title,
      artist: song.artist ?? undefined,
      suffix,
      url: streamUrl,
      quality: qualityKey,
      urgent
    }

    this.inFlightSongIds.add(song.id)
    this.queue.unshift(job)

    addPlaybackTransfer({
      songId: song.id,
      title: song.title,
      artist: song.artist ?? undefined,
      receivedBytes: 0,
      totalBytes: 0,
      urgent
    })

    void this.processQueue()
    return false
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return
    this.isProcessing = true

    try {
      await this.ensureInitialized()

      while (this.queue.length > 0) {
        const job = this.queue.shift()
        if (!job) break

        const rel = `cache/${job.songId}.${job.suffix}`
        const jobId = `cache-${job.songId}-${Date.now()}`
        this.activeJobId = jobId
        this.jobIdToSongId.set(jobId, job.songId)

        try {
          const bytes = await window.km.files.download(job.url, rel, jobId)
          if (bytes > 0) {
            const now = new Date().toISOString()
            const entry: CachedSongEntry = {
              songId: job.songId,
              relativePath: rel,
              bytes,
              lastAccess: now,
              quality: job.quality ?? null
            }

            await db.write(
              [
                {
                  sql: `INSERT INTO cachedSong(songId, relativePath, bytes, lastAccess, quality)
                        VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT(songId) DO UPDATE SET
                          relativePath = excluded.relativePath,
                          bytes = excluded.bytes,
                          lastAccess = excluded.lastAccess,
                          quality = excluded.quality`,
                  params: [entry.songId, entry.relativePath, entry.bytes, entry.lastAccess, entry.quality ?? null]
                }
              ],
              ['cachedSong']
            )

            this.index.set(job.songId, entry)
            await this.evictIfNeeded()
          }
        } catch (e) {
          log.error(`Background cache download failed for ${job.songId}: ${errorMessage(e)}`, 'playback')
        } finally {
          this.jobIdToSongId.delete(jobId)
          this.activeJobId = null
          this.inFlightSongIds.delete(job.songId)
          removePlaybackTransfer(job.songId)
        }
      }
    } finally {
      this.isProcessing = false
    }
  }

  private async evictIfNeeded(): Promise<void> {
    const limitMB = settings().streamCacheLimitMB
    if (limitMB <= 0) return
    const limitBytes = limitMB * 1024 * 1024

    let total = 0
    for (const entry of this.index.values()) {
      total += entry.bytes
    }

    if (total <= limitBytes) return

    // Sort by lastAccess ascending (oldest first)
    const sorted = Array.from(this.index.values()).sort(
      (a, b) => new Date(a.lastAccess).getTime() - new Date(b.lastAccess).getTime()
    )

    for (const victim of sorted) {
      if (total <= limitBytes) break

      try {
        await window.km.files.remove(victim.relativePath)
        await db.write(
          [{ sql: 'DELETE FROM cachedSong WHERE songId = ?', params: [victim.songId] }],
          ['cachedSong']
        )
        this.index.delete(victim.songId)
        total -= victim.bytes
      } catch (e) {
        log.error(`Eviction failed for ${victim.songId}: ${errorMessage(e)}`, 'playback')
      }
    }
  }

  async remove(songId: string): Promise<void> {
    await this.ensureInitialized()
    const entry = this.index.get(songId)
    if (!entry) return

    try {
      await window.km.files.remove(entry.relativePath)
      await db.write(
        [{ sql: 'DELETE FROM cachedSong WHERE songId = ?', params: [songId] }],
        ['cachedSong']
      )
      this.index.delete(songId)
    } catch (e) {
      log.error(`Failed to remove cached song ${songId}: ${errorMessage(e)}`, 'playback')
    }
  }

  async clear(): Promise<void> {
    await this.ensureInitialized()
    if (this.activeJobId) {
      try {
        await window.km.files.cancel(this.activeJobId)
      } catch {
        // Ignore cancellation error
      }
    }

    for (const job of this.queue) {
      removePlaybackTransfer(job.songId)
    }

    this.queue = []
    this.inFlightSongIds.clear()
    this.jobIdToSongId.clear()

    const entries = Array.from(this.index.values())
    for (const entry of entries) {
      try {
        await window.km.files.remove(entry.relativePath)
      } catch (e) {
        log.error(`Failed to remove file ${entry.relativePath}: ${errorMessage(e)}`, 'playback')
      }
    }

    await db.write([{ sql: 'DELETE FROM cachedSong', params: [] }], ['cachedSong'])
    this.index.clear()
  }

  async sizeBytes(): Promise<number> {
    await this.ensureInitialized()
    let total = 0
    for (const entry of this.index.values()) {
      total += entry.bytes
    }
    return total
  }
}

export const streamCache = new StreamCacheManager()
