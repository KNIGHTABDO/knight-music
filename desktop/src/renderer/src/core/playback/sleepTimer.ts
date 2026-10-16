// Sleep timer: duration mode with 10s volume fade-out and sample-accurate end-of-song mode.
import { create } from 'zustand'

export interface SleepTimerState {
  /** minutes > 0, 'endOfSong', or null when off. endsAt is epoch ms (undefined for endOfSong/off). */
  mode: number | 'endOfSong' | null
  endsAt?: number
}

export const useSleepTimer = create<SleepTimerState>(() => ({ mode: null }))

let timerInterval: ReturnType<typeof setInterval> | null = null
let fadeFactor = 1
let endOfSongArmed = false

type FadeCallback = (fade: number) => void
type PauseCallback = () => void

let onFadeCallback: FadeCallback | null = null
let onPauseCallback: PauseCallback | null = null

function clearTimer(): void {
  if (timerInterval) {
    clearInterval(timerInterval)
    timerInterval = null
  }
}

export const sleepTimer = {
  set(mode: number | 'endOfSong' | null): void {
    clearTimer()

    if (mode === null) {
      endOfSongArmed = false
      fadeFactor = 1
      useSleepTimer.setState({ mode: null, endsAt: undefined })
      onFadeCallback?.(1)
      return
    }

    if (mode === 'endOfSong') {
      endOfSongArmed = true
      fadeFactor = 1
      useSleepTimer.setState({ mode: 'endOfSong', endsAt: undefined })
      onFadeCallback?.(1)
      return
    }

    if (typeof mode === 'number' && mode > 0) {
      endOfSongArmed = false
      const endsAt = Date.now() + mode * 60 * 1000
      useSleepTimer.setState({ mode, endsAt })
      fadeFactor = 1
      onFadeCallback?.(1)

      timerInterval = setInterval(() => {
        const remainingMs = endsAt - Date.now()
        if (remainingMs <= 10000) {
          const factor = Math.max(0, remainingMs / 10000)
          fadeFactor = factor
          onFadeCallback?.(factor)
        }

        if (remainingMs <= 0) {
          clearTimer()
          fadeFactor = 1
          useSleepTimer.setState({ mode: null, endsAt: undefined })
          onFadeCallback?.(1)
          onPauseCallback?.()
        }
      }, 100)
    }
  },

  isEndOfSongArmed(): boolean {
    return endOfSongArmed
  },

  endOfSongReached(): void {
    clearTimer()
    endOfSongArmed = false
    fadeFactor = 1
    useSleepTimer.setState({ mode: null, endsAt: undefined })
    onFadeCallback?.(1)
  },

  getFadeFactor(): number {
    return fadeFactor
  },

  onFade(cb: FadeCallback): void {
    onFadeCallback = cb
  },

  onPause(cb: PauseCallback): void {
    onPauseCallback = cb
  }
}
