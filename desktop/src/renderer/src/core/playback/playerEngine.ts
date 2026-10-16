// Facade for Knight Music desktop playback engine:
// Gapless dual-deck Web Audio graph, source resolution, stream caching, ReplayGain,
// scrobbling, queue persistence, sleep timer, MPRIS MediaSession, and AutoMix integration.

import { create } from 'zustand'
import { useApp } from '@/app/appModel'
import type { AudioSource, RadioStation, Song } from '../api/models'
import { log } from '../support/log'
import { errorMessage, toast } from '../support/toasts'
import { settings, useSettings } from '../support/settings'
import {
  getActiveDeck,
  getDecks,
  getIdleDeck,
  initAudioGraph,
  resetDeckAutoMix,
  resumeAudioContext,
  setAudioOutputDevice,
  setDeckGain,
  setMasterVolume,
  swapDecks
} from './audioGraph'
import { computeReplayGain } from './replayGain'
import { resolveSource, type ResolvedSource } from './sources'
import { streamCache } from './streamCache'
import { scrobbler } from './scrobbler'
import { queueStore, restoreQueue } from './queueStore'
import { sleepTimer, useSleepTimer } from './sleepTimer'
import {
  type AutoMixState,
  mixSession
} from '../automix/mixSession'
import type { PlannedMix } from '../automix/plan'

export type RepeatMode = 'off' | 'all' | 'one'

export interface PlayerState {
  queue: Song[]
  /** Queue order before shuffle, to restore when shuffle is turned off. */
  originalQueue: Song[]
  index: number
  isPlaying: boolean
  isBuffering: boolean
  currentTime: number
  duration: number
  volume: number
  repeatMode: RepeatMode
  shuffleEnabled: boolean
  source: AudioSource
  /** Detailed quality / source label (e.g. "Streaming • MP3 • 249 kbps"). */
  streamInfo: string
  /** Set while an internet radio station plays (queue is empty then). */
  radio?: RadioStation
  /** audiooutput deviceId ('' = system default). */
  outputDeviceId: string
  /** AutoMix state: phase, plan, nextSongId, note */
  autoMix: AutoMixState
  /** True during mixing + tail */
  isAutoMixing: boolean
}

export const usePlayer = create<PlayerState>(() => ({
  queue: [],
  originalQueue: [],
  index: -1,
  isPlaying: false,
  isBuffering: false,
  currentTime: 0,
  duration: 0,
  volume: Number(localStorage.getItem('volume') ?? 1),
  repeatMode: 'off',
  shuffleEnabled: false,
  source: 'streaming',
  streamInfo: '',
  outputDeviceId: localStorage.getItem('outputDeviceId') ?? '',
  autoMix: { phase: 'idle' },
  isAutoMixing: false
}))

export const currentSong = (s: PlayerState = usePlayer.getState()): Song | undefined => s.queue[s.index]
export const useCurrentSong = () => usePlayer((s) => s.queue[s.index])

// Track gapless preloading state
let nextPreloaded = false
let preloadedIndex = -1
let preloadedResolved: ResolvedSource | null = null

// Track retry attempts on playback error
let retryCount = 0

// Shuffling helper
function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function cancelPreload(): void {
  nextPreloaded = false
  preloadedIndex = -1
  preloadedResolved = null
  const idle = getIdleDeck()
  idle.removeAttribute('src')
  idle.load()
}

function isFullyBuffered(el: HTMLAudioElement): boolean {
  if (!Number.isFinite(el.duration) || el.duration <= 0) return false
  const b = el.buffered
  if (!b || b.length === 0) return false
  const end = b.end(b.length - 1)
  return end >= el.duration - 0.5
}

// Wire mixSession delegate
mixSession.setDelegate({
  getActiveElement: () => getActiveDeck(),
  getIdleElement: () => getIdleDeck(),
  getCurrentSong: () => currentSong(),
  getNextCandidate: () => {
    const s = usePlayer.getState()
    const nextIdx = computeNextIndex()
    if (nextIdx >= 0 && s.queue[nextIdx]) {
      return { song: s.queue[nextIdx], index: nextIdx }
    }
    return undefined
  },
  isPlaybackActive: () => {
    const active = getActiveDeck()
    return !active.paused && active.readyState >= 2
  },
  onHandoff: (targetSong, targetIndex) => {
    const { newActive } = swapDecks()
    const s = usePlayer.getState()
    const resolved = resolveSource(targetSong)

    usePlayer.setState({
      index: targetIndex,
      currentTime: newActive.currentTime,
      duration: targetSong.duration ?? (Number.isFinite(newActive.duration) ? newActive.duration : 0),
      source: resolved?.source ?? 'cached',
      streamInfo: resolved?.streamInfo ?? '',
      isPlaying: true,
      isBuffering: false
    })

    updateMediaSession(targetSong)
    scrobbler.end()
    scrobbler.begin(targetSong)
    nextPreloaded = false
    preloadedIndex = -1
    preloadedResolved = null
    retryCount = 0

    queueStore.save(
      {
        queue: s.queue,
        originalQueue: s.originalQueue,
        index: targetIndex,
        position: newActive.currentTime,
        repeatMode: s.repeatMode,
        shuffleEnabled: s.shuffleEnabled
      },
      true
    )
  },
  onMixCancelled: (reprepareGapless) => {
    if (reprepareGapless) {
      cancelPreload()
    }
  },
  onStateChanged: (autoMix, isAutoMixing) => {
    usePlayer.setState({ autoMix, isAutoMixing })
  }
})

async function load(song: Song, autoplay: boolean, startAt = 0): Promise<void> {
  cancelPreload()
  mixSession.cancel(false)
  initAudioGraph()

  const resolved = resolveSource(song)
  if (!resolved) {
    if (useApp.getState().offline) {
      toast('Song not available offline.', 'error')
    } else {
      toast('Could not find a playable source.', 'error')
    }
    return
  }

  const active = getActiveDeck()
  resetDeckAutoMix(active)
  active.src = resolved.url
  active.currentTime = Math.max(0, startAt)

  // Apply ReplayGain to active deck
  const gain = computeReplayGain(song, settings().replayGainMode)
  setDeckGain(active, gain)
  setMasterVolume(usePlayer.getState().volume, sleepTimer.getFadeFactor())

  usePlayer.setState({
    currentTime: startAt,
    duration: song.duration ?? 0,
    source: resolved.source,
    streamInfo: resolved.streamInfo,
    isBuffering: false
  })

  updateMediaSession(song)
  scrobbler.begin(song)
  retryCount = 0

  if (autoplay) {
    await resume()
  }

  queueStore.save(
    {
      queue: usePlayer.getState().queue,
      originalQueue: usePlayer.getState().originalQueue,
      index: usePlayer.getState().index,
      position: startAt,
      repeatMode: usePlayer.getState().repeatMode,
      shuffleEnabled: usePlayer.getState().shuffleEnabled
    },
    true
  )

  void mixSession.plan()
}

async function resume(): Promise<void> {
  initAudioGraph()
  try {
    await resumeAudioContext()
    await getActiveDeck().play()
    mixSession.onResume()
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return
    log.error(`play failed: ${errorMessage(e)}`, 'playback')
    toast(`Could not play: ${errorMessage(e)}`, 'error')
  }
}

function computeNextIndex(): number {
  const { queue, index, repeatMode } = usePlayer.getState()
  if (queue.length === 0) return -1
  if (repeatMode === 'one') return index
  const next = index + 1
  if (next < queue.length) return next
  if (repeatMode === 'all') return 0
  return -1
}

function handleSongEnd(): void {
  if (sleepTimer.isEndOfSongArmed()) {
    getActiveDeck().pause()
    sleepTimer.endOfSongReached()
    usePlayer.setState({ isPlaying: false })
    return
  }

  const s = usePlayer.getState()
  if (s.repeatMode === 'one') {
    const active = getActiveDeck()
    active.currentTime = 0
    void resume()
    return
  }

  // Gapless transition if next song was preloaded
  if (nextPreloaded && preloadedIndex >= 0 && s.queue[preloadedIndex] && preloadedResolved) {
    const nextSong = s.queue[preloadedIndex]
    const resolved = preloadedResolved
    const newIdx = preloadedIndex

    const { newActive, oldActive } = swapDecks()
    oldActive.pause()

    void newActive.play().catch((e) => {
      log.error(`Gapless transition play failed: ${errorMessage(e)}`, 'playback')
    })

    usePlayer.setState({
      index: newIdx,
      currentTime: 0,
      duration: nextSong.duration ?? (Number.isFinite(newActive.duration) ? newActive.duration : 0),
      source: resolved.source,
      streamInfo: resolved.streamInfo,
      isPlaying: true,
      isBuffering: false
    })

    updateMediaSession(nextSong)
    scrobbler.begin(nextSong)
    nextPreloaded = false
    preloadedIndex = -1
    preloadedResolved = null
    retryCount = 0

    queueStore.save(
      {
        queue: s.queue,
        originalQueue: s.originalQueue,
        index: newIdx,
        position: 0,
        repeatMode: s.repeatMode,
        shuffleEnabled: s.shuffleEnabled
      },
      true
    )

    void mixSession.plan()
    return
  }

  player.next()
}

export const player = {
  play(songs: Song[], startAt = 0, shuffle = false): void {
    if (songs.length === 0) return
    let queue = songs
    let index = Math.min(Math.max(startAt, 0), songs.length - 1)
    if (shuffle) {
      const first = songs[index]
      queue = [first, ...shuffled(songs.filter((_, i) => i !== index))]
      index = 0
    }
    usePlayer.setState({ queue, originalQueue: songs, index, shuffleEnabled: shuffle, radio: undefined })
    void load(queue[index], true)
  },

  togglePlayPause(): void {
    if (usePlayer.getState().radio) {
      const el = getActiveDeck()
      if (el.paused) void resume()
      else el.pause()
      return
    }
    if (!currentSong()) return
    const el = getActiveDeck()
    if (el.paused) void resume()
    else el.pause()
  },

  next(): void {
    mixSession.onNext()
    const nextIdx = computeNextIndex()
    if (nextIdx === -1) {
      const active = getActiveDeck()
      active.pause()
      active.currentTime = 0
      usePlayer.setState({ isPlaying: false, currentTime: 0 })
      return
    }
    usePlayer.setState({ index: nextIdx })
    void load(usePlayer.getState().queue[nextIdx], true)
  },

  previous(): void {
    mixSession.onPrevious()
    const { queue, index, repeatMode } = usePlayer.getState()
    if (queue.length === 0) return
    const active = getActiveDeck()
    // Like Apple Music: past 3 s, "previous" restarts the song.
    if (active.currentTime > 3 || index === 0) {
      player.seek(0)
      return
    }
    const prevIdx = index > 0 ? index - 1 : repeatMode === 'all' ? queue.length - 1 : 0
    usePlayer.setState({ index: prevIdx })
    void load(queue[prevIdx], true)
  },

  /** Jumps to a queue position (tapping a row in Up Next). */
  jump(to: number): void {
    const { queue } = usePlayer.getState()
    if (!queue[to]) return
    mixSession.cancel(false)
    usePlayer.setState({ index: to })
    void load(queue[to], true)
  },

  seek(to: number): void {
    if (!Number.isFinite(to)) return
    const active = getActiveDeck()
    active.currentTime = Math.max(0, to)
    usePlayer.setState({ currentTime: active.currentTime })
    mixSession.onSeek(active.currentTime)
    updatePositionState()
  },

  enqueue(songs: Song[], next = false): void {
    const s = usePlayer.getState()
    if (s.queue.length === 0) return player.play(songs)
    const at = next ? s.index + 1 : s.queue.length
    const queue = [...s.queue.slice(0, at), ...songs, ...s.queue.slice(at)]
    usePlayer.setState({ queue, originalQueue: [...s.originalQueue, ...songs] })
    cancelPreload()
    mixSession.onQueueChanged()
    toast(next ? 'Playing Next' : 'Added to Queue')
    queueStore.save(
      {
        queue,
        originalQueue: usePlayer.getState().originalQueue,
        index: s.index,
        position: s.currentTime,
        repeatMode: s.repeatMode,
        shuffleEnabled: s.shuffleEnabled
      },
      false
    )
    void mixSession.plan()
  },

  removeFromQueue(position: number): void {
    const s = usePlayer.getState()
    if (position === s.index) return
    const queue = s.queue.filter((_, i) => i !== position)
    const newIdx = position < s.index ? s.index - 1 : s.index
    usePlayer.setState({ queue, index: newIdx })
    cancelPreload()
    mixSession.onQueueChanged()
    void mixSession.plan()
  },

  /** Moves a queue entry (drag to reorder in Up Next); keeps the current song current. */
  moveInQueue(from: number, to: number): void {
    const s = usePlayer.getState()
    if (from === to || !s.queue[from] || to < 0 || to >= s.queue.length) return
    const queue = [...s.queue]
    const [moved] = queue.splice(from, 1)
    queue.splice(to, 0, moved)
    const current = currentSong(s)
    usePlayer.setState({ queue, index: current ? queue.indexOf(current) : s.index })
    cancelPreload()
    mixSession.onQueueChanged()
    void mixSession.plan()
  },

  /** Removes everything after the current song. */
  clearUpNext(): void {
    const s = usePlayer.getState()
    usePlayer.setState({ queue: s.queue.slice(0, s.index + 1) })
    cancelPreload()
    mixSession.onQueueChanged()
    void mixSession.plan()
  },

  playRadio(station: RadioStation): void {
    cancelPreload()
    mixSession.cancel(false)
    initAudioGraph()
    usePlayer.setState({
      queue: [],
      originalQueue: [],
      index: -1,
      radio: station,
      currentTime: 0,
      duration: 0,
      source: 'radio',
      streamInfo: 'Live Radio'
    })
    const active = getActiveDeck()
    resetDeckAutoMix(active)
    active.src = station.streamUrl
    setDeckGain(active, 1)
    setMasterVolume(usePlayer.getState().volume, sleepTimer.getFadeFactor())

    if (navigator.mediaSession) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: station.name, artist: 'Radio' })
    }
    void resume()
  },

  async setOutputDevice(deviceId: string): Promise<void> {
    try {
      await setAudioOutputDevice(deviceId)
      usePlayer.setState({ outputDeviceId: deviceId })
      localStorage.setItem('outputDeviceId', deviceId)
    } catch (e) {
      log.error(`setOutputDevice: ${errorMessage(e)}`, 'playback')
      toast(`Could not switch output: ${errorMessage(e)}`, 'error')
    }
  },

  setVolume(volume: number): void {
    const v = Math.min(1, Math.max(0, volume))
    setMasterVolume(v, sleepTimer.getFadeFactor())
    usePlayer.setState({ volume: v })
    localStorage.setItem('volume', String(v))
  },

  setRepeatMode(mode: RepeatMode): void {
    usePlayer.setState({ repeatMode: mode })
    cancelPreload()
    mixSession.onQueueChanged()
    void mixSession.plan()
  },

  cycleRepeat(): void {
    const order: RepeatMode[] = ['off', 'all', 'one']
    const m = usePlayer.getState().repeatMode
    const nextMode = order[(order.indexOf(m) + 1) % order.length]
    player.setRepeatMode(nextMode)
  },

  toggleShuffle(): void {
    const s = usePlayer.getState()
    const song = currentSong(s)
    if (!song) return usePlayer.setState({ shuffleEnabled: !s.shuffleEnabled })
    cancelPreload()
    if (!s.shuffleEnabled) {
      const rest = shuffled(s.queue.filter((_, i) => i !== s.index))
      usePlayer.setState({ shuffleEnabled: true, originalQueue: s.queue, queue: [song, ...rest], index: 0 })
    } else {
      const original = s.originalQueue.length ? s.originalQueue : s.queue
      usePlayer.setState({ shuffleEnabled: false, queue: original, index: Math.max(0, original.findIndex((x) => x.id === song.id)) })
    }
    mixSession.onQueueChanged()
    void mixSession.plan()
  },

  /** The <audio> element of the active deck. */
  get element(): HTMLAudioElement {
    return getActiveDeck()
  },

  /** The transition being prepared or played for the AutoMix preview. */
  get plannedMix(): PlannedMix | null {
    return mixSession.plannedMix
  },

  /** Jumps to a few seconds before the transition so the blend can be heard right away. */
  previewAutoMix(): void {
    mixSession.previewAutoMix()
  },

  restoreQueue
}

// Wire sleep timer callbacks
sleepTimer.onFade((fade) => {
  setMasterVolume(usePlayer.getState().volume, fade)
})
sleepTimer.onPause(() => {
  const active = getActiveDeck()
  if (!active.paused) {
    active.pause()
  }
})

// Wire queue store restore handler
queueStore.registerRestoreHandler(async (saved) => {
  if (!saved.queue || saved.queue.length === 0) return
  const index = Math.min(Math.max(saved.index, 0), saved.queue.length - 1)
  usePlayer.setState({
    queue: saved.queue,
    originalQueue: saved.originalQueue && saved.originalQueue.length > 0 ? saved.originalQueue : saved.queue,
    index,
    currentTime: saved.position ?? 0,
    duration: saved.queue[index]?.duration ?? 0,
    repeatMode: saved.repeatMode ?? 'off',
    shuffleEnabled: saved.shuffleEnabled ?? false,
    isPlaying: false
  })
  if (saved.queue[index]) {
    await load(saved.queue[index], false, saved.position ?? 0)
  }
})

// Wire deck events to both decks
const decks = getDecks()
const elements = [decks.active, decks.idle]

elements.forEach((audioEl) => {
  audioEl.addEventListener('play', (e) => {
    if (e.target !== getActiveDeck()) return
    usePlayer.setState({ isPlaying: true })
    if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing'
  })

  audioEl.addEventListener('pause', (e) => {
    if (e.target !== getActiveDeck()) return
    mixSession.onPause()
    usePlayer.setState({ isPlaying: false })
    if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'
    queueStore.save(
      {
        queue: usePlayer.getState().queue,
        originalQueue: usePlayer.getState().originalQueue,
        index: usePlayer.getState().index,
        position: audioEl.currentTime,
        repeatMode: usePlayer.getState().repeatMode,
        shuffleEnabled: usePlayer.getState().shuffleEnabled
      },
      true
    )
  })

  audioEl.addEventListener('waiting', (e) => {
    if (e.target !== getActiveDeck()) return
    usePlayer.setState({ isBuffering: true })
  })

  audioEl.addEventListener('playing', (e) => {
    if (e.target !== getActiveDeck()) return
    usePlayer.setState({ isBuffering: false })
  })

  audioEl.addEventListener('durationchange', (e) => {
    if (e.target !== getActiveDeck()) return
    if (Number.isFinite(audioEl.duration)) {
      usePlayer.setState({ duration: audioEl.duration })
    }
  })

  let lastTimeUpdate = 0
  audioEl.addEventListener('timeupdate', (e) => {
    if (e.target !== getActiveDeck()) return
    const t = audioEl.currentTime
    const d = audioEl.duration
    const s = usePlayer.getState()

    // AutoMix tick
    mixSession.tick()

    // Scrobbler tracking
    const delta = Math.abs(t - lastTimeUpdate)
    scrobbler.addPlayed(Math.min(delta, 1))

    // Stream cache triggering (≥ 30 s or fully buffered)
    const song = currentSong(s)
    if (song && s.source === 'streaming' && (t >= 30 || isFullyBuffered(audioEl))) {
      streamCache.maybeCache(song, audioEl.src)
    }

    // Gapless preloading ~15 s before end (only if AutoMix is not actively handling a blend)
    const autoMixEngaged = settings().autoMixEnabled && s.autoMix.phase !== 'idle'
    if (!autoMixEngaged && settings().gaplessEnabled && Number.isFinite(d) && d > 0 && d - t <= 15 && !nextPreloaded) {
      const nextIdx = computeNextIndex()
      if (nextIdx >= 0 && s.queue[nextIdx]) {
        const nextSong = s.queue[nextIdx]
        const resolved = resolveSource(nextSong)
        if (resolved) {
          const idle = getIdleDeck()
          idle.src = resolved.url
          idle.currentTime = 0
          idle.load()
          setDeckGain(idle, computeReplayGain(nextSong, settings().replayGainMode))
          nextPreloaded = true
          preloadedIndex = nextIdx
          preloadedResolved = resolved
        }
      }
    }

    // Rate-limit React state updates to ~4 Hz
    if (Math.abs(t - lastTimeUpdate) < 0.25) return
    lastTimeUpdate = t
    usePlayer.setState({ currentTime: t })
    updatePositionState()

    queueStore.save(
      {
        queue: s.queue,
        originalQueue: s.originalQueue,
        index: s.index,
        position: t,
        repeatMode: s.repeatMode,
        shuffleEnabled: s.shuffleEnabled
      },
      false
    )
  })

  audioEl.addEventListener('ended', (e) => {
    if (e.target !== getActiveDeck()) return
    handleSongEnd()
  })

  audioEl.addEventListener('error', (e) => {
    if (e.target !== getActiveDeck()) return
    const s = usePlayer.getState()
    const song = currentSong(s)
    const active = getActiveDeck()
    const message = active.error?.message || `code ${active.error?.code}`
    log.error(`audio error for ${song?.id}: ${message}`, 'playback')

    // Robustness: if cached file failed, remove from cache and retry from streaming
    if (song && s.source === 'cached') {
      void streamCache.remove(song.id).then(() => {
        void load(song, true, active.currentTime)
      })
      return
    }

    // If streaming failed, retry once at the same position
    if (song && s.source === 'streaming' && retryCount === 0) {
      retryCount++
      log.info(`Retrying stream for ${song.title} from ${active.currentTime}s`, 'playback')
      void load(song, true, active.currentTime)
      return
    }

    // Fails again or non-recoverable: toast and skip to next
    toast(`Playback failed: ${song?.title ?? 'song'}`, 'error')
    player.next()
  })
})

// Listen to ReplayGain and AutoMix setting changes
useSettings.subscribe((state, prevState) => {
  if (state.replayGainMode !== prevState.replayGainMode) {
    const song = currentSong()
    const active = getActiveDeck()
    setDeckGain(active, computeReplayGain(song, state.replayGainMode))
  }
  if (state.autoMixEnabled !== prevState.autoMixEnabled) {
    if (state.autoMixEnabled) {
      void mixSession.plan()
    } else {
      mixSession.cancel(true)
    }
  }
})

function updateMediaSession(song: Song): void {
  const ms = navigator.mediaSession
  if (!ms) return
  const client = useApp.getState().client
  ms.metadata = new MediaMetadata({
    title: song.title,
    artist: song.artist ?? '',
    album: song.album ?? '',
    artwork: song.coverArt && client ? [{ src: client.coverArtURL(song.coverArt, 600), sizes: '600x600', type: 'image/jpeg' }] : []
  })
}

function updatePositionState(): void {
  const ms = navigator.mediaSession
  const active = getActiveDeck()
  if (!ms?.setPositionState || !Number.isFinite(active.duration) || active.duration <= 0) return
  try {
    ms.setPositionState({
      duration: active.duration,
      position: Math.min(active.currentTime, active.duration),
      playbackRate: 1
    })
  } catch (e) {
    log.error(`setPositionState: ${errorMessage(e)}`, 'playback')
  }
}

if (typeof navigator !== 'undefined' && navigator.mediaSession) {
  const ms = navigator.mediaSession
  ms.setActionHandler('play', () => void resume())
  ms.setActionHandler('pause', () => getActiveDeck().pause())
  ms.setActionHandler('nexttrack', () => player.next())
  ms.setActionHandler('previoustrack', () => player.previous())
  ms.setActionHandler('seekto', (d) => d.seekTime !== undefined && player.seek(d.seekTime))
  ms.setActionHandler('seekbackward', (d) => player.seek(getActiveDeck().currentTime - (d.seekOffset ?? 10)))
  ms.setActionHandler('seekforward', (d) => player.seek(getActiveDeck().currentTime + (d.seekOffset ?? 10)))
}

export { getDecks }
export { streamCache }
export { sleepTimer, useSleepTimer }
export { mixSession }
