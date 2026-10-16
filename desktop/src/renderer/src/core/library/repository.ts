import type { Album, Artist, Song } from '../api/models'
import { db } from './db'

/** Read side of the local mirror (LibraryRepository.swift). Every screen reads from here, never the network. */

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

const songs = async (sql: string, params: (string | number)[] = []) => (await db.all<SongRow>(sql, params)).map(parseSong)

export const repo = {
  homeList: (kind: string) =>
    db.all<Album>('SELECT album.* FROM homeList JOIN album ON album.id = homeList.albumId WHERE kind = ? ORDER BY position', [kind]),
  albums: (order: 'name' | 'artist' | 'recent' | 'year' = 'name') => {
    const by = {
      name: 'COALESCE(sortName, name) COLLATE NOCASE',
      artist: 'artist COLLATE NOCASE, year',
      recent: 'created DESC',
      year: 'year DESC, name COLLATE NOCASE'
    }[order]
    return db.all<Album>(`SELECT * FROM album ORDER BY ${by}`)
  },
  starredAlbums: () => db.all<Album>('SELECT * FROM album WHERE starred IS NOT NULL ORDER BY starred DESC'),
  album: (id: string) => db.get<Album>('SELECT * FROM album WHERE id = ?', [id]),
  albumSongs: (id: string) => songs('SELECT * FROM song WHERE albumId = ? ORDER BY discNumber, track, title', [id]),
  artists: () => db.all<Artist>('SELECT * FROM artist ORDER BY COALESCE(sortName, name) COLLATE NOCASE'),
  starredArtists: () => db.all<Artist>('SELECT * FROM artist WHERE starred IS NOT NULL ORDER BY name COLLATE NOCASE'),
  artist: (id: string) => db.get<Artist>('SELECT * FROM artist WHERE id = ?', [id]),
  artistAlbums: (id: string) => db.all<Album>('SELECT * FROM album WHERE artistId = ? ORDER BY year DESC, name', [id]),
  allSongs: () => songs('SELECT * FROM song ORDER BY title COLLATE NOCASE'),
  starredSongs: () => songs('SELECT * FROM song WHERE starred IS NOT NULL ORDER BY starred DESC')
}
