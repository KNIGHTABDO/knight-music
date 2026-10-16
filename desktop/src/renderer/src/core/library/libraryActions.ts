import { useApp } from '@/app/appModel'
import type { Playlist, Song } from '../api/models'
import { db } from './db'
import { storePlaylist } from './syncEngine'
import { log } from '../support/log'
import { errorMessage, toast } from '../support/toasts'

export type StarKind = 'song' | 'album' | 'artist'

function requireClient() {
  const client = useApp.getState().client
  if (!client) {
    throw new Error('Not connected to a server.')
  }
  return client
}

/**
 * Star or unstar a song, album, or artist on the server and update local DB.
 */
export async function setStarred(
  kind: StarKind,
  id: string,
  starred: boolean
): Promise<void> {
  try {
    const client = requireClient()
    if (starred) {
      if (kind === 'song') await client.star({ id })
      else if (kind === 'album') await client.star({ albumId: id })
      else if (kind === 'artist') await client.star({ artistId: id })
    } else {
      if (kind === 'song') await client.unstar({ id })
      else if (kind === 'album') await client.unstar({ albumId: id })
      else if (kind === 'artist') await client.unstar({ artistId: id })
    }

    const table = kind
    const now = starred ? new Date().toISOString() : null
    await db.write(
      [{ sql: `UPDATE ${table} SET starred = ? WHERE id = ?`, params: [now, id] }],
      [table]
    )
  } catch (e) {
    log.error(`setStarred(${kind}, ${id}, ${starred}) failed: ${errorMessage(e)}`, 'sync')
    toast(errorMessage(e), 'error')
    throw e
  }
}

export async function toggleStar(
  kind: StarKind,
  id: string,
  currentlyStarred: boolean
): Promise<void> {
  return setStarred(kind, id, !currentlyStarred)
}

/**
 * Sets song rating (0 to 5 stars, 0 clears rating) on the server and update local DB.
 */
export async function setRating(songId: string, rating: number): Promise<void> {
  try {
    const client = requireClient()
    const val = Math.max(0, Math.min(5, Math.round(rating)))
    await client.setRating(songId, val)
    await db.write(
      [
        {
          sql: 'UPDATE song SET userRating = ? WHERE id = ?',
          params: [val === 0 ? null : val, songId]
        }
      ],
      ['song']
    )
  } catch (e) {
    log.error(`setRating(${songId}, ${rating}) failed: ${errorMessage(e)}`, 'sync')
    toast(errorMessage(e), 'error')
    throw e
  }
}

/**
 * Add songs to an existing playlist on the server and refresh local DB.
 */
export async function addToPlaylist(playlistId: string, songIds: string[]): Promise<void> {
  if (songIds.length === 0) return
  try {
    const client = requireClient()
    await client.updatePlaylist(playlistId, { songIdsToAdd: songIds })
    const [playlist, songs] = await client.getPlaylist(playlistId)
    await storePlaylist(playlist, songs)
    // Also touch playlist record to notify observers
    await db.write(
      [
        {
          sql: 'UPDATE playlist SET songCount = ?, duration = ?, changed = ? WHERE id = ?',
          params: [
            songs.length,
            songs.reduce((acc: number, s: Song) => acc + (s.duration ?? 0), 0),
            playlist.changed ?? new Date().toISOString(),
            playlistId
          ]
        }
      ],
      ['playlist', 'playlistEntry']
    )
    toast(`Added to ${playlist.name}`)
  } catch (e) {
    log.error(`addToPlaylist(${playlistId}) failed: ${errorMessage(e)}`, 'sync')
    toast(errorMessage(e), 'error')
    throw e
  }
}

/**
 * Create a new playlist with optional songs and update local DB.
 */
export async function createPlaylistWith(
  name: string,
  songIds: string[] = []
): Promise<Playlist> {
  try {
    const client = requireClient()
    const [created, initialSongs] = await client.createPlaylist(name, songIds)
    let finalPlaylist = created
    let finalSongs = initialSongs

    if (songIds.length > 0 && finalSongs.length === 0) {
      try {
        const [refreshed, refSongs] = await client.getPlaylist(created.id)
        finalPlaylist = refreshed
        finalSongs = refSongs
      } catch {
        // Fall back to created
      }
    }

    await storePlaylist(finalPlaylist, finalSongs)
    await db.write(
      [
        {
          sql: 'UPDATE playlist SET songCount = ?, duration = ?, changed = ? WHERE id = ?',
          params: [
            finalSongs.length,
            finalSongs.reduce((acc: number, s: Song) => acc + (s.duration ?? 0), 0),
            finalPlaylist.changed ?? new Date().toISOString(),
            finalPlaylist.id
          ]
        }
      ],
      ['playlist', 'playlistEntry']
    )
    toast(`Added to ${finalPlaylist.name}`)
    return finalPlaylist
  } catch (e) {
    log.error(`createPlaylistWith("${name}") failed: ${errorMessage(e)}`, 'sync')
    toast(errorMessage(e), 'error')
    throw e
  }
}

/**
 * Remove a song at songIndex from playlist on the server and update local DB.
 */
export async function removeFromPlaylist(
  playlistId: string,
  songIndex: number
): Promise<void> {
  try {
    const client = requireClient()
    await client.updatePlaylist(playlistId, { songIndexesToRemove: [songIndex] })
    const [playlist, songs] = await client.getPlaylist(playlistId)
    await storePlaylist(playlist, songs)
    await db.write(
      [
        {
          sql: 'UPDATE playlist SET songCount = ?, duration = ?, changed = ? WHERE id = ?',
          params: [
            songs.length,
            songs.reduce((acc: number, s: Song) => acc + (s.duration ?? 0), 0),
            playlist.changed ?? new Date().toISOString(),
            playlistId
          ]
        }
      ],
      ['playlist', 'playlistEntry']
    )
    toast('Removed from playlist')
  } catch (e) {
    log.error(`removeFromPlaylist(${playlistId}, ${songIndex}) failed: ${errorMessage(e)}`, 'sync')
    toast(errorMessage(e), 'error')
    throw e
  }
}
