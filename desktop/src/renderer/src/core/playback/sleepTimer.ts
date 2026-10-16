// STUB — owned by d-playback. Replace entirely; keep these exported names/signatures.
import { create } from 'zustand'

/** minutes > 0, 'endOfSong', or null when off. endsAt is epoch ms (undefined for endOfSong/off). */
export const useSleepTimer = create<{ mode: number | 'endOfSong' | null; endsAt?: number }>(() => ({ mode: null }))

export const sleepTimer = {
  set(mode: number | 'endOfSong' | null): void {
    useSleepTimer.setState({ mode })
  }
}
