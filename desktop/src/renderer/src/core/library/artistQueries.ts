import type { Album, Artist, ArtistInfo, Song } from '../api/models'
import { db, useLiveQuery } from './db'
import { useApp } from '@/app/appModel'

type SongRow = Omit<Song, 'replayGain'> & { replayGain?: string | null }

function parseSong(r: SongRow): Song {
  let replayGain: Song['replayGain']
  if (r.replayGain) {
    try {
      replayGain = JSON.parse(r.replayGain)
    } catch {
      replayGain = undefined
    }
  }
  return { ...r, replayGain } as Song
}

/**
 * Returns artist image coverArt: either artist.coverArt, or falls back to
 * the coverArt of the artist's most recent album in SQLite.
 */
export function useArtistImage(artistId: string): string | undefined {
  return useLiveQuery(
    async () => {
      const artist = await db.get<{ coverArt?: string | null }>(
        'SELECT coverArt FROM artist WHERE id = ?',
        [artistId]
      )
      if (artist?.coverArt) return artist.coverArt

      const album = await db.get<{ coverArt?: string | null }>(
        'SELECT coverArt FROM album WHERE artistId = ? AND coverArt IS NOT NULL AND coverArt != "" ORDER BY year DESC, created DESC LIMIT 1',
        [artistId]
      )
      return album?.coverArt ?? undefined
    },
    ['artist', 'album'],
    [artistId]
  )
}

/**
 * Strips HTML tags and unescapes common HTML entities.
 */
export function stripHtml(html?: string | null): string {
  if (!html) return ''
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim()
}

export const artistQueries = {
  artist: (id: string) => db.get<Artist>('SELECT * FROM artist WHERE id = ?', [id]),

  albums: (artistId: string) =>
    db.all<Album>(
      'SELECT * FROM album WHERE artistId = ? ORDER BY year DESC, name COLLATE NOCASE',
      [artistId]
    ),

  allSongs: async (artistId: string) => {
    const rows = await db.all<SongRow>(
      `SELECT song.* FROM song
       LEFT JOIN album ON album.id = song.albumId
       WHERE song.artistId = ?
       ORDER BY COALESCE(album.year, song.year, 0) DESC, COALESCE(song.discNumber, 1), COALESCE(song.track, 0), song.title COLLATE NOCASE`,
      [artistId]
    )
    return rows.map(parseSong)
  },

  appearsOn: (artistId: string) =>
    db.all<Album>(
      `SELECT DISTINCT album.* FROM album
       JOIN song ON song.albumId = album.id
       WHERE song.artistId = ? AND (album.artistId IS NULL OR album.artistId != ?)
       ORDER BY album.year DESC, album.name COLLATE NOCASE`,
      [artistId, artistId]
    ),

  topSongs: async (artistId: string, artistName?: string) => {
    // 1. Check local topSong table
    const cached = await db.all<SongRow>(
      `SELECT song.* FROM topSong
       JOIN song ON song.id = topSong.songId
       WHERE topSong.artistId = ?
       ORDER BY topSong.position`,
      [artistId]
    )
    if (cached.length > 0) return cached.map(parseSong)

    // 2. If client is available, try fetching from server
    const client = useApp.getState().client
    if (client && artistName) {
      try {
        const remote = await client.getTopSongs(artistName, 20)
        if (remote.length > 0) {
          await db.upsert('song', remote)
          await db.write(
            [
              { sql: 'DELETE FROM topSong WHERE artistId = ?', params: [artistId] },
              ...remote.map((s, i) => ({
                sql: 'INSERT INTO topSong(artistId, position, songId) VALUES (?, ?, ?)',
                params: [artistId, i, s.id]
              }))
            ],
            ['topSong']
          )
          return remote
        }
      } catch {
        // Fall back to local plays
      }
    }

    // 3. Fallback: most played songs locally
    const mostPlayed = await db.all<SongRow>(
      'SELECT * FROM song WHERE artistId = ? AND playCount > 0 ORDER BY playCount DESC, played DESC LIMIT 10',
      [artistId]
    )
    if (mostPlayed.length > 0) return mostPlayed.map(parseSong)

    // 4. Fallback: any songs by artist
    const anySongs = await db.all<SongRow>(
      'SELECT * FROM song WHERE artistId = ? ORDER BY COALESCE(track, 0) LIMIT 10',
      [artistId]
    )
    return anySongs.map(parseSong)
  },

  artistInfo: async (artistId: string): Promise<ArtistInfo | undefined> => {
    // Check cached artistInfo
    try {
      const cached = await db.get<{ json: string; fetchedAt: string }>(
        'SELECT json, fetchedAt FROM artistInfo WHERE artistId = ?',
        [artistId]
      )
      if (cached) {
        const ageMs = Date.now() - new Date(cached.fetchedAt).getTime()
        if (ageMs < 14 * 86400 * 1000) {
          return JSON.parse(cached.json) as ArtistInfo
        }
      }
    } catch {}

    const client = useApp.getState().client
    if (client) {
      try {
        const info = await client.getArtistInfo2(artistId)
        await db.write(
          [
            {
              sql: 'INSERT INTO artistInfo(artistId, json, fetchedAt) VALUES (?, ?, ?) ON CONFLICT(artistId) DO UPDATE SET json = excluded.json, fetchedAt = excluded.fetchedAt',
              params: [artistId, JSON.stringify(info), new Date().toISOString()]
            }
          ],
          ['artistInfo']
        )
        return info
      } catch {}
    }

    // Try returning stale cached info if network failed
    try {
      const stale = await db.get<{ json: string }>(
        'SELECT json FROM artistInfo WHERE artistId = ?',
        [artistId]
      )
      if (stale) return JSON.parse(stale.json) as ArtistInfo
    } catch {}

    return undefined
  },

  similarArtists: async (similar: { id: string }[]) => {
    if (similar.length === 0) return []
    const ids = similar.map((s) => s.id)
    const marks = ids.map(() => '?').join(',')
    return db.all<Artist>(
      `SELECT * FROM artist WHERE id IN (${marks}) ORDER BY name COLLATE NOCASE`,
      ids
    )
  }
}
