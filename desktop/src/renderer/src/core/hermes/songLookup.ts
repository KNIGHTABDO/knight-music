import type { Song } from '@/core/api/models'
import { db } from '@/core/library/db'

type SongRow = Omit<Song, 'replayGain'> & { replayGain?: string | null }

export function parseSong(r: SongRow): Song {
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

function ftsPattern(text: string): string | null {
  const words = text.split(/[^a-zA-Z0-9]+/).filter(Boolean)
  if (words.length === 0) return null
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' AND ')
}

function likePattern(text: string): string {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
  return `%${escaped}%`
}

export const songLookup = {
  async getById(id: string): Promise<Song | undefined> {
    const row = await db.get<SongRow>('SELECT * FROM song WHERE id = ?', [id])
    return row ? parseSong(row) : undefined
  },

  async getByIds(ids: string[]): Promise<Song[]> {
    if (!ids || ids.length === 0) return []
    const placeholders = ids.map(() => '?').join(',')
    const rows = await db.all<SongRow>(`SELECT * FROM song WHERE id IN (${placeholders})`, ids)
    return rows.map(parseSong)
  },

  /**
   * Searches local DB candidates using the same priority as ArrivalWatcher.swift:
   * 1. specificId if given
   * 2. FTS5 on clean title (up to 30)
   * 3. Recently added (up to 50)
   * 4. LIKE on title (up to 30)
   */
  async findCandidates(cleanTitle: string, specificId?: string): Promise<Song[]> {
    const candidates: Song[] = []
    const seen = new Set<string>()

    const addSongs = (rows: SongRow[]) => {
      for (const row of rows) {
        if (!seen.has(row.id)) {
          seen.add(row.id)
          candidates.push(parseSong(row))
        }
      }
    }

    // 1. Specific ID
    if (specificId) {
      try {
        const row = await db.get<SongRow>('SELECT * FROM song WHERE id = ?', [specificId])
        if (row) addSongs([row])
      } catch {
        // ignore
      }
    }

    const trimmed = cleanTitle.trim()

    // 2. FTS5
    if (trimmed) {
      const match = ftsPattern(trimmed)
      if (match) {
        try {
          const ftsRows = await db.all<SongRow>(
            'SELECT song.* FROM song JOIN songFts ON songFts.rowid = song.rowid WHERE songFts MATCH ? ORDER BY bm25(songFts) LIMIT 30',
            [match]
          )
          addSongs(ftsRows)
        } catch {
          // ignore
        }
      }
    }

    // 3. Recently added
    try {
      const recentRows = await db.all<SongRow>('SELECT * FROM song ORDER BY created DESC LIMIT 50')
      addSongs(recentRows)
    } catch {
      // ignore
    }

    // 4. LIKE fallback
    if (trimmed) {
      try {
        const like = likePattern(trimmed)
        const likeRows = await db.all<SongRow>(
          "SELECT * FROM song WHERE title LIKE ? ESCAPE '\\' LIMIT 30",
          [like]
        )
        addSongs(likeRows)
      } catch {
        // ignore
      }
    }

    return candidates
  }
}
