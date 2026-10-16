// Scrobbler: handles now-playing reports, listening duration tracking, and scrobble queue persistence.
import type { Song } from '../api/models'
import { settings } from '../support/settings'
import { useApp } from '@/app/appModel'
import { db } from '../library/db'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'

interface PendingScrobbleRecord {
  id: number
  songId: string
  time: string
  submission: number | boolean
}

class Scrobbler {
  private song?: Song
  private startedAt = new Date()
  private played = 0
  private submitted = false
  private isFlushing = false

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => void this.flushPending())
    }
  }

  begin(song: Song): void {
    this.song = song
    this.startedAt = new Date()
    this.played = 0
    this.submitted = false

    if (!settings().scrobblingEnabled) return

    void this.flushPending()

    const { client, offline } = useApp.getState()
    if (!client || offline) return

    const id = song.id
    client.scrobble(id, this.startedAt, false).catch((e) => {
      log.error(`Now-playing report failed: ${errorMessage(e)}`, 'playback')
    })
  }

  addPlayed(deltaSeconds: number): void {
    if (!this.song || this.submitted || !settings().scrobblingEnabled) return

    this.played += deltaSeconds
    const total = this.song.duration ?? 0
    const reachedHalf = total >= 30 && this.played >= total * 0.5
    if (reachedHalf || this.played >= 240) {
      this.submit(this.song, this.startedAt)
    }
  }

  end(): void {
    this.song = undefined
  }

  async flushPending(): Promise<void> {
    if (this.isFlushing || !settings().scrobblingEnabled) return
    const { client, offline } = useApp.getState()
    if (!client || offline) return

    this.isFlushing = true
    try {
      while (true) {
        let rows: PendingScrobbleRecord[] = []
        try {
          rows = await db.all<PendingScrobbleRecord>(
            'SELECT id, songId, time, submission FROM pendingScrobble ORDER BY id ASC LIMIT 50'
          )
        } catch (e) {
          log.error(`Pending scrobble read failed: ${errorMessage(e)}`, 'playback')
          return
        }

        if (rows.length === 0) return

        for (const row of rows) {
          try {
            await client.scrobble(row.songId, new Date(row.time), Boolean(row.submission))
          } catch (e) {
            log.error(`Pending scrobble flush failed: ${errorMessage(e)}`, 'playback')
            return
          }

          try {
            await db.write(
              [{ sql: 'DELETE FROM pendingScrobble WHERE id = ?', params: [row.id] }],
              ['pendingScrobble']
            )
          } catch (e) {
            log.error(`Pending scrobble delete failed: ${errorMessage(e)}`, 'playback')
            return
          }
        }
      }
    } finally {
      this.isFlushing = false
    }
  }

  private submit(song: Song, at: Date): void {
    this.submitted = true
    const { client, offline } = useApp.getState()

    if (offline || !client) {
      this.storePending(song.id, at)
      return
    }

    client
      .scrobble(song.id, at, true)
      .then(() => {
        void this.flushPending()
      })
      .catch((e) => {
        log.error(`Scrobble failed, queued: ${errorMessage(e)}`, 'playback')
        this.storePending(song.id, at)
      })
  }

  private storePending(songId: string, time: Date): void {
    void db
      .write(
        [
          {
            sql: 'INSERT INTO pendingScrobble(songId, time, submission) VALUES (?, ?, 1)',
            params: [songId, time.toISOString()]
          }
        ],
        ['pendingScrobble']
      )
      .catch((e) => {
        log.error(`Storing pending scrobble failed: ${errorMessage(e)}`, 'playback')
      })
  }
}

export const scrobbler = new Scrobbler()
