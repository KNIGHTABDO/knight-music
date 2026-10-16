import { useEffect, useSyncExternalStore } from 'react'
import type { Song } from '../api/models'
import { useSettings } from '../support/settings'
import type { AnimatedArtwork } from './types'
import {
  getCachedAnimatedArtwork,
  resolveAnimatedArtwork,
  subscribeAnimatedArtwork
} from './animatedArtworkStore'

export type { AnimatedArtwork }

/**
 * Resolves animated artwork for a song (per album, memoized in memory with promise deduplication).
 * Re-renders when the artwork is ready, and respects the animatedArtworkEnabled setting.
 */
export function useAnimatedArtwork(song?: Song): AnimatedArtwork | undefined {
  const enabled = useSettings((s) => s.animatedArtworkEnabled)
  const albumId = song?.albumId ?? ''

  const artwork = useSyncExternalStore(
    (callback) => (enabled && albumId ? subscribeAnimatedArtwork(albumId, callback) : () => {}),
    () => (enabled && albumId ? getCachedAnimatedArtwork(albumId) : undefined)
  )

  useEffect(() => {
    if (!enabled || !song || !albumId) return
    void resolveAnimatedArtwork(song)
  }, [enabled, song, albumId])

  return artwork
}

export { resolveAnimatedArtwork }
