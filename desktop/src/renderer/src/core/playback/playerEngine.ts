import { create } from 'zustand'
import { useApp } from '@/app/appModel'
import type { AudioSource, RadioStation, Song } from '../api/models'
import { log } from '../support/log'
import { errorMessage, toast } from '../support/toasts'

export type RepeatMode = 'off' | 'all' | 'one'

interface PlayerState {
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
  /** Set while an internet radio station plays (queue is empty then). */
  radio?: RadioStation
  /** audiooutput deviceId ('' = system default). */
  outputDeviceId: string
}

/**
 * Port of PlayerEngine.swift (contract names kept). Audio runs through a Web Audio graph
 * (element → gain → destination) so AutoMix can add a second deck, filters and timed fades.
 * MediaSession makes Chromium publish MPRIS: media keys, the XFCE panel and lock screen widgets.
 */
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
  outputDeviceId: localStorage.getItem('outputDeviceId') ?? ''
}))

export const currentSong = (s: PlayerState = usePlayer.getState()): Song | undefined => s.queue[s.index]
export const useCurrentSong = () => usePlayer((s) => s.queue[s.index])

let context: AudioContext | undefined
let gain: GainNode | undefined
const audio = new Audio()
audio.crossOrigin = 'anonymous'
audio.preload = 'auto'

function graph(): void {
  if (context) return
  context = new AudioContext({ latencyHint: 'playback' })
  const source = context.createMediaElementSource(audio)
  gain = context.createGain()
  gain.gain.value = usePlayer.getState().volume
  source.connect(gain).connect(context.destination)
}

function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

async function load(song: Song, autoplay: boolean, startAt = 0): Promise<void> {
  const client = useApp.getState().client
  if (!client) {
    toast('Not connected to a server.', 'error')
    return
  }
  graph()
  audio.src = client.streamURL(song.id)
  audio.currentTime = startAt
  usePlayer.setState({ currentTime: startAt, duration: song.duration ?? 0, source: 'streaming' })
  updateMediaSession(song)
  if (autoplay) await resume()
}

async function resume(): Promise<void> {
  graph()
  try {
    if (context?.state === 'suspended') await context.resume()
    await audio.play()
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return
    log.error(`play failed: ${errorMessage(e)}`, 'playback')
    toast(`Could not play: ${errorMessage(e)}`, 'error')
  }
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
    usePlayer.setState({ queue, originalQueue: songs, index, shuffleEnabled: shuffle })
    void load(queue[index], true)
  },

  togglePlayPause(): void {
    if (!currentSong()) return
    if (audio.paused) void resume()
    else audio.pause()
  },

  next(): void {
    const { queue, index, repeatMode } = usePlayer.getState()
    if (queue.length === 0) return
    let nextIndex = index + 1
    if (nextIndex >= queue.length) {
      if (repeatMode !== 'all') {
        audio.pause()
        audio.currentTime = 0
        return
      }
      nextIndex = 0
    }
    usePlayer.setState({ index: nextIndex })
    void load(queue[nextIndex], true)
  },

  previous(): void {
    const { queue, index } = usePlayer.getState()
    if (queue.length === 0) return
    // Like Apple Music: past 3 s, "previous" restarts the song.
    if (audio.currentTime > 3 || index === 0) {
      player.seek(0)
      return
    }
    usePlayer.setState({ index: index - 1 })
    void load(queue[index - 1], true)
  },

  /** Jumps to a queue position (tapping a row in Up Next). */
  jump(to: number): void {
    const { queue } = usePlayer.getState()
    if (!queue[to]) return
    usePlayer.setState({ index: to })
    void load(queue[to], true)
  },

  seek(to: number): void {
    if (!Number.isFinite(to)) return
    audio.currentTime = Math.max(0, to)
    usePlayer.setState({ currentTime: audio.currentTime })
  },

  enqueue(songs: Song[], next = false): void {
    const s = usePlayer.getState()
    if (s.queue.length === 0) return player.play(songs)
    const at = next ? s.index + 1 : s.queue.length
    const queue = [...s.queue.slice(0, at), ...songs, ...s.queue.slice(at)]
    usePlayer.setState({ queue, originalQueue: [...s.originalQueue, ...songs] })
    toast(next ? 'Playing Next' : 'Added to Queue')
  },

  removeFromQueue(position: number): void {
    const s = usePlayer.getState()
    if (position === s.index) return
    const queue = s.queue.filter((_, i) => i !== position)
    usePlayer.setState({ queue, index: position < s.index ? s.index - 1 : s.index })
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
  },

  /** Removes everything after the current song. */
  clearUpNext(): void {
    const s = usePlayer.getState()
    usePlayer.setState({ queue: s.queue.slice(0, s.index + 1) })
  },

  playRadio(station: RadioStation): void {
    graph()
    usePlayer.setState({ queue: [], originalQueue: [], index: -1, radio: station, currentTime: 0, duration: 0, source: 'radio' })
    audio.src = station.streamUrl
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: station.name, artist: 'Radio' })
    void resume()
  },

  async setOutputDevice(deviceId: string): Promise<void> {
    graph()
    try {
      await (context as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(deviceId)
      usePlayer.setState({ outputDeviceId: deviceId })
      localStorage.setItem('outputDeviceId', deviceId)
    } catch (e) {
      log.error(`setSinkId: ${errorMessage(e)}`, 'playback')
      toast(`Could not switch output: ${errorMessage(e)}`, 'error')
    }
  },

  setVolume(volume: number): void {
    const v = Math.min(1, Math.max(0, volume))
    if (gain) gain.gain.setTargetAtTime(v, context!.currentTime, 0.02)
    usePlayer.setState({ volume: v })
    localStorage.setItem('volume', String(v))
  },

  setRepeatMode(mode: RepeatMode): void {
    usePlayer.setState({ repeatMode: mode })
  },

  cycleRepeat(): void {
    const order: RepeatMode[] = ['off', 'all', 'one']
    const m = usePlayer.getState().repeatMode
    usePlayer.setState({ repeatMode: order[(order.indexOf(m) + 1) % order.length] })
  },

  toggleShuffle(): void {
    const s = usePlayer.getState()
    const song = currentSong(s)
    if (!song) return usePlayer.setState({ shuffleEnabled: !s.shuffleEnabled })
    if (!s.shuffleEnabled) {
      const rest = shuffled(s.queue.filter((_, i) => i !== s.index))
      usePlayer.setState({ shuffleEnabled: true, originalQueue: s.queue, queue: [song, ...rest], index: 0 })
    } else {
      const original = s.originalQueue.length ? s.originalQueue : s.queue
      usePlayer.setState({ shuffleEnabled: false, queue: original, index: Math.max(0, original.findIndex((x) => x.id === song.id)) })
    }
  },

  /** The <audio> element, for the AutoMix second deck and diagnostics. */
  get element(): HTMLAudioElement {
    return audio
  }
}

audio.addEventListener('play', () => {
  usePlayer.setState({ isPlaying: true })
  if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing'
})
audio.addEventListener('pause', () => {
  usePlayer.setState({ isPlaying: false })
  if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'
})
audio.addEventListener('waiting', () => usePlayer.setState({ isBuffering: true }))
audio.addEventListener('playing', () => usePlayer.setState({ isBuffering: false }))
audio.addEventListener('durationchange', () => {
  if (Number.isFinite(audio.duration)) usePlayer.setState({ duration: audio.duration })
})
let lastTimeUpdate = 0
audio.addEventListener('timeupdate', () => {
  const t = audio.currentTime
  // timeupdate fires ~4×/s; skip sub-250 ms changes to keep React renders down.
  if (Math.abs(t - lastTimeUpdate) < 0.25) return
  lastTimeUpdate = t
  usePlayer.setState({ currentTime: t })
  updatePositionState()
})
audio.addEventListener('ended', () => {
  if (usePlayer.getState().repeatMode === 'one') {
    audio.currentTime = 0
    void resume()
  } else player.next()
})
audio.addEventListener('error', () => {
  const song = currentSong()
  const message = audio.error?.message || `code ${audio.error?.code}`
  log.error(`audio error for ${song?.id}: ${message}`, 'playback')
  toast(`Playback failed: ${song?.title ?? 'song'}`, 'error')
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
  if (!ms?.setPositionState || !Number.isFinite(audio.duration) || audio.duration <= 0) return
  try {
    ms.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 })
  } catch (e) {
    log.error(`setPositionState: ${errorMessage(e)}`, 'playback')
  }
}

if (navigator.mediaSession) {
  const ms = navigator.mediaSession
  ms.setActionHandler('play', () => void resume())
  ms.setActionHandler('pause', () => audio.pause())
  ms.setActionHandler('nexttrack', () => player.next())
  ms.setActionHandler('previoustrack', () => player.previous())
  ms.setActionHandler('seekto', (d) => d.seekTime !== undefined && player.seek(d.seekTime))
  ms.setActionHandler('seekbackward', (d) => player.seek(audio.currentTime - (d.seekOffset ?? 10)))
  ms.setActionHandler('seekforward', (d) => player.seek(audio.currentTime + (d.seekOffset ?? 10)))
}
