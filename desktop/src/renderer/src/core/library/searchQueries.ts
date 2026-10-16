import type { Album, Artist, Genre, Song } from '../api/models'
import { db } from './db'

export interface SearchResults {
  artists: Artist[]
  albums: Album[]
  songs: Song[]
}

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
 * FTS5 MATCH expression: every word becomes a quoted prefix term ("word"*), ANDed together.
 */
export function ftsPattern(text: string): string | null {
  const words = text.split(/[^a-zA-Z0-9]+/).filter(Boolean)
  if (words.length === 0) return null
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' AND ')
}

export function likePattern(text: string): string {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
  return `%${escaped}%`
}

/**
 * Local search against SQLite mirror: FTS5 prefix queries first, ranked with bm25(),
 * then filled with LIKE queries if below limit.
 */
export async function searchLocal(text: string, limit = 25): Promise<SearchResults> {
  const q = text.trim()
  if (!q) {
    return { artists: [], albums: [], songs: [] }
  }

  const match = ftsPattern(q)
  const like = likePattern(q)

  let artists: Artist[] = []
  let albums: Album[] = []
  let songs: Song[] = []

  if (match) {
    try {
      artists = await db.all<Artist>(
        'SELECT artist.* FROM artist JOIN artistFts ON artistFts.rowid = artist.rowid WHERE artistFts MATCH ? ORDER BY bm25(artistFts) LIMIT ?',
        [match, limit]
      )
    } catch {
      artists = []
    }

    try {
      albums = await db.all<Album>(
        'SELECT album.* FROM album JOIN albumFts ON albumFts.rowid = album.rowid WHERE albumFts MATCH ? ORDER BY bm25(albumFts) LIMIT ?',
        [match, limit]
      )
    } catch {
      albums = []
    }

    try {
      const songRows = await db.all<SongRow>(
        'SELECT song.* FROM song JOIN songFts ON songFts.rowid = song.rowid WHERE songFts MATCH ? ORDER BY bm25(songFts) LIMIT ?',
        [match, limit]
      )
      songs = songRows.map(parseSong)
    } catch {
      songs = []
    }
  }

  // Fallback with LIKE if we have fewer results than limit
  if (artists.length < limit) {
    try {
      const more = await db.all<Artist>(
        "SELECT * FROM artist WHERE name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT ?",
        [like, limit]
      )
      const have = new Set(artists.map((a) => a.id))
      for (const a of more) {
        if (!have.has(a.id) && artists.length < limit) {
          artists.push(a)
          have.add(a.id)
        }
      }
    } catch {}
  }

  if (albums.length < limit) {
    try {
      const more = await db.all<Album>(
        "SELECT * FROM album WHERE name LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT ?",
        [like, like, limit]
      )
      const have = new Set(albums.map((a) => a.id))
      for (const a of more) {
        if (!have.has(a.id) && albums.length < limit) {
          albums.push(a)
          have.add(a.id)
        }
      }
    } catch {}
  }

  if (songs.length < limit) {
    try {
      const moreRows = await db.all<SongRow>(
        "SELECT * FROM song WHERE title LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\' OR album LIKE ? ESCAPE '\\' ORDER BY title COLLATE NOCASE LIMIT ?",
        [like, like, like, limit]
      )
      const have = new Set(songs.map((s) => s.id))
      for (const r of moreRows) {
        if (!have.has(r.id) && songs.length < limit) {
          songs.push(parseSong(r))
          have.add(r.id)
        }
      }
    } catch {}
  }

  return { artists, albums, songs }
}

/**
 * Fetch top genres for the empty search state.
 */
export async function getGenres(limit = 40): Promise<Genre[]> {
  try {
    return await db.all<Genre>(
      'SELECT value, songCount, albumCount FROM genre WHERE value IS NOT NULL AND value != "" ORDER BY songCount DESC, value COLLATE NOCASE LIMIT ?',
      [limit]
    )
  } catch {
    return []
  }
}
