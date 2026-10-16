import { useApp } from '@/app/appModel'
import type { Song, StructuredLyrics } from '../api/models'
import { db } from '../library/db'
import { log } from '../support/log'

interface CachedLyricsRow {
  json: string
  fetchedAt: string
}

interface FallbackLyricsResponse {
  lyrics?: {
    artist?: string
    title?: string
    text?: string
    value?: string
  }
}

/**
 * Fetches lyrics for a song, checking local DB cache first,
 * then OpenSubsonic getLyricsBySongId, falling back to Subsonic getLyrics(artist, title).
 * Caches results in the SQLite `lyrics` table.
 */
export async function fetchLyrics(song: Song): Promise<StructuredLyrics[]> {
  const songId = song.id

  // 1. Check local database cache
  try {
    const cached = await db.get<CachedLyricsRow>('SELECT json, fetchedAt FROM lyrics WHERE songId = ?', [songId])
    if (cached?.json) {
      const parsed: StructuredLyrics[] = JSON.parse(cached.json)
      const fetchedTime = new Date(cached.fetchedAt).getTime()
      const ageMs = Date.now() - fetchedTime
      const isOffline = useApp.getState().offline

      // Found lyrics are kept indefinitely; "empty" results are cached for 7 days
      if (parsed.length > 0 || ageMs < 7 * 86400 * 1000 || isOffline) {
        return parsed
      }
    }
  } catch (e) {
    log.error(`Reading cached lyrics for ${songId} failed: ${String(e)}`, 'library')
  }

  const client = useApp.getState().client
  if (!client || useApp.getState().offline) {
    return []
  }

  let result: StructuredLyrics[] = []

  // 2. Fetch via getLyricsBySongId (OpenSubsonic structured lyrics)
  try {
    result = await client.getLyricsBySongId(songId)
  } catch (e) {
    log.error(`getLyricsBySongId failed for ${songId}: ${String(e)}`, 'api')
  }

  // 3. Fallback to getLyrics(artist, title) if structured lyrics returned nothing
  if (result.length === 0 && (song.artist || song.title)) {
    try {
      // Subsonic API getLyrics endpoint accepts artist and title
      const raw = await (client as unknown as { perform<T>(endpoint: string, params: [string, unknown][]): Promise<T> })
        .perform<FallbackLyricsResponse>('getLyrics', [
          ['artist', song.artist ?? ''],
          ['title', song.title]
        ])

      const text = raw.lyrics?.text ?? raw.lyrics?.value
      if (text && typeof text === 'string' && text.trim().length > 0) {
        const lines = text
          .split(/\r?\n/)
          .map((line) => ({ value: line }))

        result = [
          {
            synced: false,
            displayArtist: song.artist ?? undefined,
            displayTitle: song.title,
            line: lines
          }
        ]
      }
    } catch (e) {
      log.error(`getLyrics fallback failed for ${songId}: ${String(e)}`, 'api')
    }
  }

  // 4. Cache JSON to SQLite table `lyrics`
  try {
    await db.write(
      [
        {
          sql: 'INSERT INTO lyrics(songId, json, fetchedAt) VALUES (?, ?, ?) ON CONFLICT(songId) DO UPDATE SET json = excluded.json, fetchedAt = excluded.fetchedAt',
          params: [songId, JSON.stringify(result), new Date().toISOString()]
        }
      ],
      ['lyrics']
    )
  } catch (e) {
    log.error(`Caching lyrics for ${songId} failed: ${String(e)}`, 'library')
  }

  return result
}
