import type { Playlist } from '../api/models'
import type { SubsonicClient } from '../api/subsonic'
import { db, type Statement } from './db'
import { storePlaylist } from './syncEngine'
import { log } from '../support/log'

interface PlaylistEntryRow {
  playlistId: string
  position: number
  songId: string
}

export async function createPlaylistAction(
  client: SubsonicClient,
  name: string,
  songIds: string[] = []
): Promise<Playlist> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Playlist name cannot be empty')
  const [playlist, songs] = await client.createPlaylist(trimmed, songIds)
  await storePlaylist(playlist, songs)
  log.info(`Created playlist "${playlist.name}" (${playlist.id})`, 'playlists')
  return playlist
}

export async function deletePlaylistAction(client: SubsonicClient, id: string): Promise<void> {
  const prevPlaylist = await db.get<Playlist>('SELECT * FROM playlist WHERE id = ?', [id])
  const prevEntries = await db.all<PlaylistEntryRow>(
    'SELECT * FROM playlistEntry WHERE playlistId = ? ORDER BY position',
    [id]
  )

  // Optimistic delete
  await db.write(
    [
      { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [id] },
      { sql: 'DELETE FROM playlist WHERE id = ?', params: [id] }
    ],
    ['playlist', 'playlistEntry']
  )

  try {
    await client.deletePlaylist(id)
    log.info(`Deleted playlist ${id}`, 'playlists')
  } catch (error) {
    log.error(`Failed to delete playlist ${id}, rolling back: ${error}`, 'playlists')
    // Rollback
    if (prevPlaylist) {
      await db.upsert('playlist', [prevPlaylist])
    }
    if (prevEntries.length > 0) {
      await db.write(
        prevEntries.map((e) => ({
          sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
          params: [e.playlistId, e.position, e.songId]
        })),
        ['playlistEntry']
      )
    }
    throw error
  }
}

export async function renamePlaylistAction(
  client: SubsonicClient,
  id: string,
  newName: string
): Promise<void> {
  const trimmed = newName.trim()
  if (!trimmed) throw new Error('Playlist name cannot be empty')
  const prev = await db.get<Playlist>('SELECT * FROM playlist WHERE id = ?', [id])
  if (!prev) throw new Error('Playlist not found')

  // Optimistic update
  await db.write([{ sql: 'UPDATE playlist SET name = ? WHERE id = ?', params: [trimmed, id] }], ['playlist'])

  try {
    await client.updatePlaylist(id, { name: trimmed })
    log.info(`Renamed playlist ${id} to "${trimmed}"`, 'playlists')
  } catch (error) {
    log.error(`Failed to rename playlist ${id}, rolling back: ${error}`, 'playlists')
    await db.write([{ sql: 'UPDATE playlist SET name = ? WHERE id = ?', params: [prev.name, id] }], ['playlist'])
    throw error
  }
}

export async function updatePlaylistDescriptionAction(
  client: SubsonicClient,
  id: string,
  comment: string
): Promise<void> {
  const prev = await db.get<Playlist>('SELECT * FROM playlist WHERE id = ?', [id])
  if (!prev) throw new Error('Playlist not found')

  // Optimistic update
  await db.write([{ sql: 'UPDATE playlist SET comment = ? WHERE id = ?', params: [comment, id] }], ['playlist'])

  try {
    await client.updatePlaylist(id, { comment })
    log.info(`Updated description for playlist ${id}`, 'playlists')
  } catch (error) {
    log.error(`Failed to update playlist description ${id}, rolling back: ${error}`, 'playlists')
    await db.write(
      [{ sql: 'UPDATE playlist SET comment = ? WHERE id = ?', params: [prev.comment ?? null, id] }],
      ['playlist']
    )
    throw error
  }
}

export async function removeSongFromPlaylistAction(
  client: SubsonicClient,
  playlistId: string,
  songIndex: number
): Promise<void> {
  const prevEntries = await db.all<PlaylistEntryRow>(
    'SELECT * FROM playlistEntry WHERE playlistId = ? ORDER BY position',
    [playlistId]
  )
  const prevPlaylist = await db.get<Playlist>('SELECT * FROM playlist WHERE id = ?', [playlistId])
  if (!prevEntries[songIndex]) {
    throw new Error(`Song at index ${songIndex} not found in playlist`)
  }

  const newEntries = prevEntries.filter((_, i) => i !== songIndex)
  const newStatements = [
    { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlistId] },
    ...newEntries.map((e, i) => ({
      sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
      params: [playlistId, i, e.songId]
    })),
    {
      sql: 'UPDATE playlist SET songCount = MAX(0, COALESCE(songCount, 1) - 1) WHERE id = ?',
      params: [playlistId]
    }
  ]

  // Optimistic rewrite
  await db.write(newStatements, ['playlistEntry', 'playlist'])

  try {
    await client.updatePlaylist(playlistId, { songIndexesToRemove: [songIndex] })
    log.info(`Removed song at index ${songIndex} from playlist ${playlistId}`, 'playlists')
  } catch (error) {
    log.error(`Failed to remove song at index ${songIndex}, rolling back: ${error}`, 'playlists')
    // Rollback
    const rollback: Statement[] = [
      { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlistId] },
      ...prevEntries.map((e) => ({
        sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
        params: [playlistId, e.position, e.songId]
      }))
    ]
    if (prevPlaylist) {
      rollback.push({
        sql: 'UPDATE playlist SET songCount = ? WHERE id = ?',
        params: [prevPlaylist.songCount ?? null, playlistId]
      })
    }
    await db.write(rollback, ['playlistEntry', 'playlist'])
    throw error
  }
}

export async function reorderPlaylistEntriesAction(
  client: SubsonicClient,
  playlistId: string,
  fromIndex: number,
  toIndex: number
): Promise<void> {
  if (fromIndex === toIndex) return

  const prevEntries = await db.all<PlaylistEntryRow>(
    'SELECT * FROM playlistEntry WHERE playlistId = ? ORDER BY position',
    [playlistId]
  )

  if (!prevEntries[fromIndex] || toIndex < 0 || toIndex >= prevEntries.length) {
    return
  }

  const reordered = [...prevEntries]
  const [moved] = reordered.splice(fromIndex, 1)
  reordered.splice(toIndex, 0, moved)

  const rewriteStatements = [
    { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlistId] },
    ...reordered.map((e, i) => ({
      sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
      params: [playlistId, i, e.songId]
    }))
  ]

  // Optimistic rewrite
  await db.write(rewriteStatements, ['playlistEntry'])

  const newSongIds = reordered.map((e) => e.songId)
  try {
    // Attempt Subsonic createPlaylist overwrite (the standard OpenSubsonic/Navidrome contract for replacing songs)
    const anyClient = client as unknown as { perform: (endpoint: string, params: [string, unknown][], idempotent: boolean) => Promise<unknown> }
    if (typeof anyClient.perform === 'function') {
      try {
        await anyClient.perform(
          'createPlaylist',
          [['playlistId', playlistId], ...newSongIds.map((id): [string, unknown] => ['songId', id])],
          false
        )
      } catch {
        // Fallback: updatePlaylist remove all and re-add in order
        const removeIndexes = prevEntries.map((_, i) => i)
        await client.updatePlaylist(playlistId, {
          songIndexesToRemove: removeIndexes,
          songIdsToAdd: newSongIds
        })
      }
    } else {
      const removeIndexes = prevEntries.map((_, i) => i)
      await client.updatePlaylist(playlistId, {
        songIndexesToRemove: removeIndexes,
        songIdsToAdd: newSongIds
      })
    }
    log.info(`Reordered playlist ${playlistId}: ${fromIndex} -> ${toIndex}`, 'playlists')
  } catch (error) {
    log.error(`Failed to reorder playlist ${playlistId}, rolling back: ${error}`, 'playlists')
    // Rollback
    const rollback = [
      { sql: 'DELETE FROM playlistEntry WHERE playlistId = ?', params: [playlistId] },
      ...prevEntries.map((e) => ({
        sql: 'INSERT INTO playlistEntry(playlistId, position, songId) VALUES (?, ?, ?)',
        params: [playlistId, e.position, e.songId]
      }))
    ]
    await db.write(rollback, ['playlistEntry'])
    throw error
  }
}
