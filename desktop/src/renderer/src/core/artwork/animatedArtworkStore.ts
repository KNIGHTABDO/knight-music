import { useApp } from '@/app/appModel'
import { settings } from '../support/settings'
import { log } from '../support/log'
import type { Song } from '../api/models'
import type { AnimatedArtwork, CachedAnimArtEntry } from './types'
import { artistCandidates, cleanAlbumName, safeAlbumId } from './cleaner'
import { resolveMp4FromMaster } from './hlsParser'
import { searchM8tec, type M8tecSearchOutcome } from './m8tec'
import { isAnimatedImage } from './imageAnimation'

const RETRY_INTERVAL_MS = 30 * 24 * 3600 * 1000 // 30-day TTL for "none"

const memoryCache = new Map<string, AnimatedArtwork | null>()
const inflight = new Map<string, Promise<AnimatedArtwork | undefined>>()
const listeners = new Map<string, Set<() => void>>()

export function getCachedAnimatedArtwork(albumId: string): AnimatedArtwork | undefined {
  const cached = memoryCache.get(albumId)
  return cached ?? undefined
}

export function subscribeAnimatedArtwork(albumId: string, callback: () => void): () => void {
  if (!albumId) return () => {}
  let set = listeners.get(albumId)
  if (!set) {
    set = new Set()
    listeners.set(albumId, set)
  }
  set.add(callback)
  return () => {
    const s = listeners.get(albumId)
    if (s) {
      s.delete(callback)
      if (s.size === 0) listeners.delete(albumId)
    }
  }
}

function notifyAlbum(albumId: string): void {
  const set = listeners.get(albumId)
  if (set) {
    for (const cb of set) {
      cb()
    }
  }
}

function loadLocalEntry(albumId: string): CachedAnimArtEntry | null {
  try {
    const raw = localStorage.getItem(`animArt:${albumId}`)
    if (!raw) return null
    return JSON.parse(raw) as CachedAnimArtEntry
  } catch {
    return null
  }
}

function saveLocalEntry(albumId: string, entry: CachedAnimArtEntry): void {
  try {
    localStorage.setItem(`animArt:${albumId}`, JSON.stringify(entry))
  } catch (e) {
    log.error(`saveLocalEntry animArt:${albumId} failed: ${e}`, 'artwork')
  }
}

/**
 * Checks if files already exist on disk, returning km-file:// URLs.
 * "Already-downloaded files: check km.files.exists first."
 */
async function checkFilesOnDisk(safeId: string): Promise<AnimatedArtwork | null> {
  if (!window.km?.files?.exists) return null
  try {
    const relSquare = `artwork/${safeId}-square.mp4`
    const relTall = `artwork/${safeId}-tall.mp4`
    const [hasSquare, hasTall] = await Promise.all([
      window.km.files.exists(relSquare),
      window.km.files.exists(relTall)
    ])

    if (hasSquare) {
      return {
        square: `km-file://${relSquare}`,
        tall: hasTall ? `km-file://${relTall}` : undefined,
        kind: 'video'
      }
    }
    if (hasTall) {
      return {
        square: `km-file://${relTall}`,
        tall: `km-file://${relTall}`,
        kind: 'video'
      }
    }
  } catch (e) {
    log.error(`checkFilesOnDisk error for ${safeId}: ${e}`, 'artwork')
  }
  return null
}

/**
 * Resolves animated artwork for a song (deduplicating concurrent requests per album).
 */
export async function resolveAnimatedArtwork(song?: Song): Promise<AnimatedArtwork | undefined> {
  const albumId = song?.albumId
  if (!albumId) return undefined

  // Return in-memory cached result if already resolved
  if (memoryCache.has(albumId)) {
    return memoryCache.get(albumId) ?? undefined
  }

  // Dedupe concurrent in-flight requests for this album
  const existing = inflight.get(albumId)
  if (existing) return existing

  const promise = (async (): Promise<AnimatedArtwork | undefined> => {
    const safeId = safeAlbumId(albumId)

    // 1. Check disk first (works offline and when online)
    const diskHit = await checkFilesOnDisk(safeId)
    if (diskHit) {
      memoryCache.set(albumId, diskHit)
      notifyAlbum(albumId)
      return diskHit
    }

    // 2. Setting and online gate
    const isEnabled = settings().animatedArtworkEnabled
    const isOnline = navigator.onLine && !useApp.getState().offline
    if (!isEnabled || !isOnline) {
      return undefined
    }

    // 3. Check localStorage cache
    const cachedEntry = loadLocalEntry(albumId)
    if (cachedEntry) {
      if (!cachedEntry.found) {
        const ttl = cachedEntry.retryAfter ?? (cachedEntry.checkedAt + RETRY_INTERVAL_MS)
        if (Date.now() < ttl) {
          memoryCache.set(albumId, null)
          notifyAlbum(albumId)
          return undefined
        }
      } else if (cachedEntry.kind === 'image') {
        const client = useApp.getState().client
        if (song.coverArt && client) {
          const artwork: AnimatedArtwork = {
            square: client.coverArtURL(song.coverArt, 600),
            kind: 'image'
          }
          memoryCache.set(albumId, artwork)
          notifyAlbum(albumId)
          return artwork
        }
      }
    }

    // 4. m8tec search
    let outcome: M8tecSearchOutcome = { kind: 'miss' }
    if (song.artist && song.album) {
      const cleaned = cleanAlbumName(song.album)
      for (const candidate of artistCandidates(song.artist)) {
        outcome = await searchM8tec(candidate, cleaned)
        if (outcome.kind !== 'miss') break
      }
    }

    if (outcome.kind === 'found') {
      const { square: squareMaster, tall: tallMaster } = outcome
      let gotSquare = false
      let gotTall = false
      const relSquare = `artwork/${safeId}-square.mp4`
      const relTall = `artwork/${safeId}-tall.mp4`

      if (squareMaster) {
        try {
          const squareMp4 = await resolveMp4FromMaster(squareMaster)
          if (squareMp4 && window.km?.files?.download) {
            await window.km.files.download(squareMp4, relSquare, `artwork-${safeId}-sq-${Date.now()}`)
            gotSquare = true
          }
        } catch (e) {
          log.error(`square download failed for ${albumId}: ${e}`, 'artwork')
        }
      }

      if (tallMaster) {
        try {
          const tallMp4 = await resolveMp4FromMaster(tallMaster)
          if (tallMp4 && window.km?.files?.download) {
            await window.km.files.download(tallMp4, relTall, `artwork-${safeId}-tl-${Date.now()}`)
            gotTall = true
          }
        } catch (e) {
          log.error(`tall download failed for ${albumId}: ${e}`, 'artwork')
        }
      }

      if (gotSquare || gotTall) {
        saveLocalEntry(albumId, {
          found: true,
          square: gotSquare,
          tall: gotTall,
          kind: 'video',
          checkedAt: Date.now()
        })
        const result: AnimatedArtwork = {
          square: gotSquare ? `km-file://${relSquare}` : `km-file://${relTall}`,
          tall: gotTall ? `km-file://${relTall}` : undefined,
          kind: 'video'
        }
        memoryCache.set(albumId, result)
        notifyAlbum(albumId)
        return result
      }

      // Download failed due to network/transient issue; do not cache miss as 30-day "none"
      return undefined
    }

    if (outcome.kind === 'transient') {
      log.info(`m8tec lookup transient failure for ${albumId}`, 'artwork')
      return undefined
    }

    // 5. Fallback: check album cover for animated WebP or animated GIF
    const client = useApp.getState().client
    if (song.coverArt && client) {
      try {
        const coverUrl = client.coverArtURL(song.coverArt, 600)
        const res = await fetch(coverUrl)
        if (res.ok) {
          const buffer = await res.arrayBuffer()
          const bytes = new Uint8Array(buffer)
          if (isAnimatedImage(bytes)) {
            saveLocalEntry(albumId, {
              found: true,
              square: true,
              tall: false,
              kind: 'image',
              checkedAt: Date.now()
            })
            const result: AnimatedArtwork = {
              square: coverUrl,
              kind: 'image'
            }
            memoryCache.set(albumId, result)
            notifyAlbum(albumId)
            return result
          }
        }
      } catch (e) {
        log.error(`cover animation check failed for ${albumId}: ${e}`, 'artwork')
      }
    }

    // 6. Verified none -> cache miss with 30-day TTL
    saveLocalEntry(albumId, {
      found: false,
      checkedAt: Date.now(),
      retryAfter: Date.now() + RETRY_INTERVAL_MS
    })
    memoryCache.set(albumId, null)
    notifyAlbum(albumId)
    return undefined
  })()

  inflight.set(albumId, promise)
  try {
    return await promise
  } finally {
    inflight.delete(albumId)
  }
}
