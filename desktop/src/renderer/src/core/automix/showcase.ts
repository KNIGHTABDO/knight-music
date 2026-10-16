import { useApp } from '@/app/appModel'
import { settings, useSettings } from '../support/settings'
import { autoMixClient } from './autoMixClient'
import { db } from '../library/db'
import { storePlaylist } from '../library/syncEngine'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'
import { player } from '../playback/playerEngine'
import type { Song } from '../api/models'

export const SHOWCASE_PLAYLIST_NAME = 'AutoMix Showcase'

let lastShowcaseIds: string[] = []
let intervalId: ReturnType<typeof setInterval> | undefined
let serviceStarted = false

/** Resolves an ordered list of song IDs from the local SQLite database. */
export async function getSongsByIds(ids: string[]): Promise<Song[]> {
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(',')
  const rows = await db.all<Song>(
    `SELECT * FROM song WHERE id IN (${placeholders})`,
    ids
  )
  const byId = new Map(rows.map((s) => [s.id, s]))
  return ids.map((id) => byId.get(id)).filter((s): s is Song => s !== undefined)
}

/**
 * Creates or updates the server playlist "AutoMix Showcase" with the current
 * beat-matched showcase sequence, and mirrors it into the local DB.
 */
export async function syncAutoMixShowcase(force = false): Promise<void> {
  const s = settings()
  if (!s.autoMixEnabled) return

  const app = useApp.getState()
  if (app.phase !== 'ready' || app.offline || !app.client) return

  try {
    const ids = await autoMixClient.showcase(50)
    if (ids.length < 3) return

    if (!force && lastShowcaseIds.length === ids.length && lastShowcaseIds.every((id, idx) => id === ids[idx])) {
      return
    }

    const playlists = await app.client.getPlaylists()
    const existing = playlists.find((p) => p.name === SHOWCASE_PLAYLIST_NAME)

    if (existing) {
      await app.client.replacePlaylistSongs(existing.id, ids)
      const [playlist, songs] = await app.client.getPlaylist(existing.id)
      await storePlaylist(playlist, songs)
    } else {
      const [playlist, songs] = await app.client.createPlaylist(SHOWCASE_PLAYLIST_NAME, ids)
      await storePlaylist(playlist, songs)
    }

    lastShowcaseIds = ids
    log.info(`AutoMix Showcase: ${ids.length} songs, every transition beat-matched`, 'automix')
  } catch (e) {
    log.error(`AutoMix Showcase not updated: ${errorMessage(e)}`, 'automix')
  }
}

/**
 * Plays the AutoMix Showcase playlist songs in beat-matched order.
 */
export async function playAutoMixShowcase(): Promise<boolean> {
  let ids = lastShowcaseIds
  if (ids.length < 2) {
    ids = await autoMixClient.showcase(50)
  }
  if (ids.length < 2) return false

  const songs = await getSongsByIds(ids)
  if (songs.length < 2) return false

  player.play(songs, 0, false)
  return true
}

/**
 * Starts the AutoMix Showcase periodic updater (runs on startup when ready and every 300 s).
 */
export function initAutoMixShowcaseService(): void {
  if (serviceStarted) return
  serviceStarted = true

  // Check on startup if ready
  if (useApp.getState().phase === 'ready') {
    void syncAutoMixShowcase()
  }

  // Subscribe to app readiness
  useApp.subscribe((state, prev) => {
    if (state.phase === 'ready' && prev.phase !== 'ready') {
      void syncAutoMixShowcase()
    }
  })

  // Subscribe to autoMixEnabled setting toggle
  useSettings.subscribe((state, prev) => {
    if (state.autoMixEnabled && !prev.autoMixEnabled) {
      void syncAutoMixShowcase(true)
    }
  })

  // Periodic refresh every 300 s
  intervalId = setInterval(() => {
    void syncAutoMixShowcase()
  }, 300 * 1000)
}

export function stopAutoMixShowcaseService(): void {
  if (intervalId) {
    clearInterval(intervalId)
    intervalId = undefined
  }
  serviceStarted = false
}

// Automatically start showcase service on import
initAutoMixShowcaseService()
