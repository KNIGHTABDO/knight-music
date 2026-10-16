import { db } from '../library/db'

export interface AlbumStorage {
  albumId: string
  albumName?: string | null
  artist?: string | null
  coverArt?: string | null
  songCount: number
  bytes: number
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const val = bytes / Math.pow(1024, i)
  return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`
}

export async function fetchAlbumBreakdown(): Promise<AlbumStorage[]> {
  try {
    const rows = await db.all<AlbumStorage>(
      `SELECT song.albumId AS albumId,
              MAX(song.album) AS albumName,
              MAX(song.artist) AS artist,
              MAX(song.coverArt) AS coverArt,
              COUNT(*) AS songCount,
              COALESCE(SUM(download.bytes), 0) AS bytes
       FROM download
       JOIN song ON song.id = download.songId
       WHERE download.state = 'done' AND song.albumId IS NOT NULL
       GROUP BY song.albumId
       ORDER BY bytes DESC`
    )
    return rows
  } catch {
    return []
  }
}
