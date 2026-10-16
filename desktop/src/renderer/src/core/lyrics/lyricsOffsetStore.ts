import { create } from 'zustand'

const STORAGE_KEY = 'LyricsUserOffsetsBySongId'

function loadOffsets(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Record<string, number>
  } catch {
    return {}
  }
}

interface OffsetStoreState {
  offsets: Record<string, number>
  userOffset: (songId: string) => number
  setOffset: (songId: string, offsetMs: number) => void
  adjustOffset: (songId: string, deltaMs: number) => void
  resetOffset: (songId: string) => void
}

export const useLyricsOffsetStore = create<OffsetStoreState>((set, get) => ({
  offsets: loadOffsets(),

  userOffset(songId: string): number {
    return get().offsets[songId] ?? 0
  },

  setOffset(songId: string, offsetMs: number): void {
    set((state) => {
      const next = { ...state.offsets }
      if (offsetMs === 0) {
        delete next[songId]
      } else {
        next[songId] = offsetMs
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return { offsets: next }
    })
  },

  adjustOffset(songId: string, deltaMs: number): void {
    const current = get().userOffset(songId)
    get().setOffset(songId, current + deltaMs)
  },

  resetOffset(songId: string): void {
    get().setOffset(songId, 0)
  }
}))

export const lyricsOffsetStore = {
  userOffset: (songId: string): number => useLyricsOffsetStore.getState().userOffset(songId),
  setOffset: (songId: string, offsetMs: number): void => useLyricsOffsetStore.getState().setOffset(songId, offsetMs),
  adjustOffset: (songId: string, deltaMs: number): void => useLyricsOffsetStore.getState().adjustOffset(songId, deltaMs),
  resetOffset: (songId: string): void => useLyricsOffsetStore.getState().resetOffset(songId),

  effectiveOffset(serverOffsetMs: number | undefined | null, songId: string): number {
    return (serverOffsetMs ?? 0) + lyricsOffsetStore.userOffset(songId)
  },

  formatOffset(offsetMs: number): string {
    if (offsetMs === 0) return 'In sync'
    const sec = Math.abs(offsetMs) / 1000
    return offsetMs > 0 ? `+${sec.toFixed(1)}s` : `−${sec.toFixed(1)}s`
  }
}
