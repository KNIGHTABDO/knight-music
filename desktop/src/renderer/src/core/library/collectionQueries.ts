import type { Album, Genre, Playlist, RadioStation, Song } from '../api/models'
import { db } from './db'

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

export type AlbumSort = 'title' | 'artist' | 'year' | 'recentlyAdded' | 'mostPlayed'
export type AlbumFilter = 'all' | 'favorites' | 'downloaded'

export const collectionQueries = {
  playlists: () => db.all<Playlist>('SELECT * FROM playlist ORDER BY name COLLATE NOCASE'),

  playlist: (id: string) => db.get<Playlist>('SELECT * FROM playlist WHERE id = ?', [id]),

  playlistSongs: async (id: string): Promise<Song[]> => {
    const rows = await db.all<SongRow>(
      `SELECT song.* FROM playlistEntry
       JOIN song ON song.id = playlistEntry.songId
       WHERE playlistEntry.playlistId = ?
       ORDER BY playlistEntry.position`,
      [id]
    )
    return rows.map(parseSong)
  },

  genres: () => db.all<Genre>('SELECT * FROM genre ORDER BY value COLLATE NOCASE'),

  genreAlbums: (genre: string) =>
    db.all<Album>(
      'SELECT * FROM album WHERE genre = ? COLLATE NOCASE ORDER BY COALESCE(sortName, name) COLLATE NOCASE',
      [genre]
    ),

  genreSongs: async (genre: string, limit?: number): Promise<Song[]> => {
    const limitClause = typeof limit === 'number' && limit > 0 ? ` LIMIT ${limit}` : ''
    const rows = await db.all<SongRow>(
      `SELECT song.* FROM song WHERE genre = ? COLLATE NOCASE ORDER BY title COLLATE NOCASE${limitClause}`,
      [genre]
    )
    return rows.map(parseSong)
  },

  radioStations: () => db.all<RadioStation>('SELECT * FROM radioStation ORDER BY name COLLATE NOCASE'),

  albums: (options: { sort?: AlbumSort; filter?: AlbumFilter; starred?: boolean } = {}) => {
    const { sort = 'title', filter = 'all', starred = false } = options

    const orderBy = {
      title: 'COALESCE(album.sortName, album.name) COLLATE NOCASE',
      artist: 'album.artist COLLATE NOCASE, album.year, album.name COLLATE NOCASE',
      year: 'album.year DESC, album.name COLLATE NOCASE',
      recentlyAdded: 'album.created DESC, album.name COLLATE NOCASE',
      mostPlayed: 'album.playCount DESC, album.played DESC, album.name COLLATE NOCASE'
    }[sort]

    const conditions: string[] = []
    const params: (string | number)[] = []

    if (starred || filter === 'favorites') {
      conditions.push('album.starred IS NOT NULL')
    } else if (filter === 'downloaded') {
      conditions.push(
        `album.id IN (
          SELECT DISTINCT song.albumId FROM song
          JOIN download ON download.songId = song.id
          WHERE download.state = 'completed' AND song.albumId IS NOT NULL
        )`
      )
    }

    const whereClause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
    return db.all<Album>(`SELECT * FROM album${whereClause} ORDER BY ${orderBy}`, params)
  }
}
