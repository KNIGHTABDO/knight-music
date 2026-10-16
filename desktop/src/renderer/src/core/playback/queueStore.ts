// Queue persistence: saves queue and playback position to localStorage, restores on startup, and syncs with server.
import type { Song } from '../api/models'
import { useApp } from '@/app/appModel'
import { settings } from '../support/settings'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'

export interface SavedPlayQueue {
  queue: Song[]
  originalQueue: Song[]
  index: number
  position: number
  repeatMode: 'off' | 'all' | 'one'
  shuffleEnabled: boolean
  savedAt: string
}

export interface QueueSnapshot {
  queue: Song[]
  originalQueue: Song[]
  index: number
  position: number
  repeatMode: 'off' | 'all' | 'one'
  shuffleEnabled: boolean
}

type RestoreHandler = (saved: SavedPlayQueue) => Promise<void>

class PlayQueueStore {
  private lastSaveTime = 0
  private saveTimeout: ReturnType<typeof setTimeout> | null = null
  private serverSaveTimeout: ReturnType<typeof setTimeout> | null = null
  private latestSnapshot: QueueSnapshot | null = null
  private restoreHandler: RestoreHandler | null = null
  private restored = false

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        this.flushImmediate()
      })
    }

    useApp.subscribe((state, prev) => {
      if (state.phase === 'ready' && prev.phase !== 'ready') {
        void this.restoreQueue()
      }
    })
  }

  registerRestoreHandler(handler: RestoreHandler): void {
    this.restoreHandler = handler
    if (useApp.getState().phase === 'ready' && !this.restored) {
      void this.restoreQueue()
    }
  }

  save(snapshot: QueueSnapshot, immediate = false): void {
    this.latestSnapshot = snapshot
    const now = Date.now()

    if (immediate) {
      this.flushImmediate()
      return
    }

    if (now - this.lastSaveTime >= 5000) {
      this.flushImmediate()
    } else if (!this.saveTimeout) {
      const waitMs = Math.max(100, 5000 - (now - this.lastSaveTime))
      this.saveTimeout = setTimeout(() => {
        this.saveTimeout = null
        this.flushImmediate()
      }, waitMs)
    }

    this.scheduleServerSave()
  }

  private flushImmediate(): void {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout)
      this.saveTimeout = null
    }

    if (!this.latestSnapshot) return
    const accountId = useApp.getState().account?.id ?? 'default'
    const key = `playQueue:${accountId}`

    const data: SavedPlayQueue = {
      ...this.latestSnapshot,
      savedAt: new Date().toISOString()
    }

    try {
      localStorage.setItem(key, JSON.stringify(data))
      this.lastSaveTime = Date.now()
    } catch (e) {
      log.error(`Failed to save play queue: ${errorMessage(e)}`, 'playback')
    }
  }

  private scheduleServerSave(): void {
    if (!settings().syncPlayQueueWithServer) return
    if (this.serverSaveTimeout) return

    this.serverSaveTimeout = setTimeout(() => {
      this.serverSaveTimeout = null
      void this.pushServerQueue()
    }, 5000)
  }

  private async pushServerQueue(): Promise<void> {
    if (!settings().syncPlayQueueWithServer) return
    const { client, offline } = useApp.getState()
    if (!client || offline || !this.latestSnapshot) return

    const { queue, index, position } = this.latestSnapshot
    if (queue.length === 0) return

    const windowStart = Math.max(0, index - 20)
    const windowSlice = queue.slice(windowStart, Math.min(queue.length, windowStart + 500))
    const ids = windowSlice.map((s) => s.id)
    const currentSongId = queue[index]?.id
    const positionMs = Math.max(0, Math.round(position * 1000))

    try {
      await client.savePlayQueue(ids, currentSongId, positionMs)
    } catch (e) {
      log.error(`Server savePlayQueue failed: ${errorMessage(e)}`, 'playback')
    }
  }

  load(): SavedPlayQueue | null {
    const accountId = useApp.getState().account?.id ?? 'default'
    const key = `playQueue:${accountId}`
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return null
      return JSON.parse(raw) as SavedPlayQueue
    } catch {
      return null
    }
  }

  async restoreQueue(): Promise<void> {
    if (this.restored) return
    const saved = this.load()
    if (!saved || !saved.queue || saved.queue.length === 0) return
    if (!this.restoreHandler) return

    this.restored = true
    try {
      await this.restoreHandler(saved)
    } catch (e) {
      log.error(`Restore queue failed: ${errorMessage(e)}`, 'playback')
    }
  }
}

export const queueStore = new PlayQueueStore()
export const restoreQueue = (): Promise<void> => queueStore.restoreQueue()
