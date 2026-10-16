import { usePlayer } from '../playback/playerEngine'
import { settings } from '../support/settings'
import { autoMixClient } from './autoMixClient'
import { streamCache } from '../playback/streamCache'
import type { Song } from '../api/models'

let prefetchTimer: ReturnType<typeof setTimeout> | undefined
let lastSignature = ''

/**
 * Calculates upcoming sequence of up to 21 songs starting from current position,
 * taking repeat and shuffle order into account.
 */
export function getUpcomingSongSequence(limit = 21): Song[] {
  const { queue, index, repeatMode } = usePlayer.getState()
  if (index < 0 || index >= queue.length) return []

  const result: Song[] = [queue[index]]
  if (repeatMode === 'one') {
    return result
  }

  let curr = index
  for (let i = 1; i < limit; i++) {
    let next = curr + 1
    if (next >= queue.length) {
      if (repeatMode === 'all') {
        next = 0
      } else {
        break
      }
    }
    if (next === curr) break
    result.push(queue[next])
    curr = next
  }

  return result
}

/**
 * Builds consecutive pairs (from, to) from upcoming songs, deduped by "from>to".
 */
export function buildUpcomingPairs(songs: Song[]): [string, string][] {
  if (songs.length < 2) return []
  const seen = new Set<string>()
  const pairs: [string, string][] = []

  for (let i = 0; i < songs.length - 1; i++) {
    const fromId = songs[i].id
    const toId = songs[i + 1].id
    if (!fromId || !toId || fromId === toId) continue
    const key = `${fromId}>${toId}`
    if (!seen.has(key)) {
      seen.add(key)
      pairs.push([fromId, toId])
    }
  }

  return pairs
}

/**
 * Debounced queue prefetcher (~1s).
 * Whenever queue or index changes and AutoMix is on, fetches plans in batch.
 */
export function scheduleUpcomingPrefetch(delayMs = 1000): void {
  if (prefetchTimer) {
    clearTimeout(prefetchTimer)
    prefetchTimer = undefined
  }

  if (!settings().autoMixEnabled) return

  prefetchTimer = setTimeout(() => {
    prefetchTimer = undefined
    if (!settings().autoMixEnabled) return

    const songs = getUpcomingSongSequence(21)
    const pairs = buildUpcomingPairs(songs)
    if (pairs.length === 0) return

    const signature = pairs.map(([f, t]) => `${f}>${t}`).join(',')
    if (signature === lastSignature) return
    lastSignature = signature

    void autoMixClient.plans(pairs)
  }, delayMs)
}

/**
 * Ensures the next song's audio is cached locally before the transition.
 * Sets urgent = true in transfers store.
 */
export function ensureNextSongLocal(song: Song): boolean {
  return streamCache.prioritize(song, undefined, undefined, true)
}

export function resetPrefetchSignature(): void {
  lastSignature = ''
}
