import { useApp, getSyncEngine } from '@/app/appModel'
import type { Song } from '@/core/api/models'
import { log } from '@/core/support/log'
import { toast } from '@/core/support/toasts'
import type { AddedTrack } from './knightAddedParser'
import { songLookup } from './songLookup'
import { useConversationStore } from './conversationStore'

const PENDING_WATCHES_STORAGE_KEY = 'knight_pending_arrival_watches'

export interface PendingArrivalWatch {
  conversationId: string
  messageId: string
  tracks: AddedTrack[]
  startedAt: string // ISO 8601
}

// MARK: - Normalization & Matching Rules

/**
 * Normalizes a string for matching: lowercase, strip diacritics, remove "(feat. …)", "[…]", "(…)",
 * punctuation, quotes, and extra whitespace.
 * Pure unit function.
 */
export function normalizeForMatch(input: string): string {
  if (!input) return ''
  let text = input.toLowerCase()
  // Normalize diacritics
  text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

  // Remove bracketed content: [...]
  text = text.replace(/\[[^\]]*\]/g, '')

  // Remove parenthetical content: (...)
  text = text.replace(/\([^)]*\)/g, '')

  // Remove unparenthesized feature credits: feat., ft., featuring
  text = text.replace(/\b(?:feat|ft|featuring)\b\.?[^,;]*/gi, '')

  // Strip quotes and apostrophes completely
  text = text.replace(/['"’‘“”`]/g, '')

  // Replace any remaining punctuation/symbols with a space
  text = text.replace(/[^a-z0-9]/gi, ' ')

  // Collapse extra spaces and trim
  return text.trim().replace(/\s+/g, ' ')
}

/**
 * Extracts artist tokens from an artist string.
 * Handles multiple artists separated by "/", ",", ";", "&", "+", or feature credits.
 * Pure unit function.
 */
export function extractArtistTokens(artist: string): string[] {
  if (!artist) return []
  const tokens: string[] = []
  const fullNormalized = normalizeForMatch(artist)
  if (fullNormalized) {
    tokens.push(fullNormalized)
  }

  const separatorPattern = /[,;/&+]|\b(?:feat\.?|ft\.?|featuring|vs\.?|with|and)\b/gi
  const parts = artist.split(separatorPattern)

  for (const part of parts) {
    const n = normalizeForMatch(part)
    if (n && !tokens.includes(n)) {
      tokens.push(n)
    }
  }
  return tokens
}

/**
 * Checks if any artist token matches between track artist and song artist.
 * Pure unit function.
 */
export function artistOverlaps(trackArtist: string, songArtist: string): boolean {
  const trackTokens = extractArtistTokens(trackArtist)
  const songTokens = extractArtistTokens(songArtist)
  if (trackTokens.length === 0 || songTokens.length === 0) return false

  for (const t of trackTokens) {
    for (const s of songTokens) {
      if (t === s) return true
      if (Math.min(t.length, s.length) >= 3 && (t.includes(s) || s.includes(t))) {
        return true
      }
    }
  }
  return false
}

/**
 * Matches an AddedTrack against a Song from the local database or server.
 * Pure unit function.
 */
export function matchesTrack(track: AddedTrack, song: Song): boolean {
  const tTitle = normalizeForMatch(track.title)
  const sTitle = normalizeForMatch(song.title)
  if (!tTitle || !sTitle) return false

  const titleMatches = tTitle === sTitle || tTitle.includes(sTitle) || sTitle.includes(tTitle)
  if (!titleMatches) return false

  const songArtist = song.artist
  if (!songArtist) return false
  return artistOverlaps(track.artist, songArtist)
}

// MARK: - ArrivalWatcher Class

export class ArrivalWatcher {
  private activeControllers = new Map<string, AbortController>()
  private importStatuses = new Map<string, string>()
  private matchedSongsCache = new Map<string, Song[]>()
  private listeners = new Set<() => void>()

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        void this.resumePendingWatches()
      })
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const l of this.listeners) l()
  }

  getImportStatus(messageId: string): string | undefined {
    return this.importStatuses.get(messageId)
  }

  setImportStatus(messageId: string, status?: string): void {
    if (status === undefined) {
      this.importStatuses.delete(messageId)
    } else {
      this.importStatuses.set(messageId, status)
    }
    this.notify()
  }

  getMatchedSongs(messageId: string): Song[] {
    return this.matchedSongsCache.get(messageId) ?? []
  }

  setMatchedSongs(messageId: string, songs: Song[]): void {
    this.matchedSongsCache.set(messageId, songs)
    this.notify()
  }

  appendMatchedSong(conversationId: string, messageId: string, song: Song): void {
    const existing = this.matchedSongsCache.get(messageId) ?? []
    if (!existing.some((s) => s.id === song.id)) {
      this.matchedSongsCache.set(messageId, [...existing, song])
      this.notify()
    }

    const store = useConversationStore.getState()
    const convo = store.getConversation(conversationId)
    if (convo) {
      const msgIndex = convo.messages.findIndex((m) => m.id === messageId)
      if (msgIndex >= 0) {
        const msg = convo.messages[msgIndex]
        if (!msg.matchedSongIds.includes(song.id)) {
          const updatedMessages = [...convo.messages]
          updatedMessages[msgIndex] = {
            ...msg,
            matchedSongIds: [...msg.matchedSongIds, song.id]
          }
          void store.save({
            ...convo,
            messages: updatedMessages,
            updatedAt: new Date().toISOString()
          })
        }
      }
    }
  }

  // MARK: - Persistence

  private loadPendingWatches(): PendingArrivalWatch[] {
    try {
      const raw = localStorage.getItem(PENDING_WATCHES_STORAGE_KEY)
      if (!raw) return []
      return (JSON.parse(raw) as PendingArrivalWatch[]) ?? []
    } catch {
      return []
    }
  }

  private savePendingWatches(watches: PendingArrivalWatch[]): void {
    try {
      localStorage.setItem(PENDING_WATCHES_STORAGE_KEY, JSON.stringify(watches))
    } catch {
      // ignore
    }
  }

  private addPendingWatch(watch: PendingArrivalWatch): void {
    const list = this.loadPendingWatches().filter((w) => w.messageId !== watch.messageId)
    list.push(watch)
    this.savePendingWatches(list)
  }

  private removePendingWatch(messageId: string): void {
    const list = this.loadPendingWatches().filter((w) => w.messageId !== messageId)
    this.savePendingWatches(list)
  }

  // MARK: - Watch Execution

  watch(conversationId: string, messageId: string, tracks: AddedTrack[], startedAt?: string): void {
    if (!tracks || tracks.length === 0) return

    // Cancel any existing task for this message
    this.activeControllers.get(messageId)?.abort()
    const controller = new AbortController()
    this.activeControllers.set(messageId, controller)

    const watchStart = startedAt ?? new Date().toISOString()
    this.addPendingWatch({
      conversationId,
      messageId,
      tracks,
      startedAt: watchStart
    })

    this.setImportStatus(messageId, 'Importing to library…')

    void this.performWatch(conversationId, messageId, tracks, watchStart, controller.signal)
  }

  private async performWatch(
    conversationId: string,
    messageId: string,
    tracks: AddedTrack[],
    watchStartISO: string,
    signal: AbortSignal
  ): Promise<void> {
    log.info(`ArrivalWatcher [${messageId}]: Starting arrival watch for ${tracks.length} track(s)`, 'hermes')

    const startTime = new Date(watchStartISO).getTime()
    let remainingTracks = [...tracks]

    // Remove tracks already matched
    const alreadyMatched = this.getMatchedSongs(messageId)
    if (alreadyMatched.length > 0) {
      remainingTracks = remainingTracks.filter((track) => {
        return !alreadyMatched.some((song) => matchesTrack(track, song))
      })
    }

    if (remainingTracks.length === 0) {
      log.info(`ArrivalWatcher [${messageId}]: All tracks already matched`, 'hermes')
      this.setImportStatus(messageId, undefined)
      this.removePendingWatch(messageId)
      this.activeControllers.delete(messageId)
      return
    }

    const appState = useApp.getState()
    const client = appState.client

    // 1. Ask Navidrome for a quick scan
    if (client) {
      log.info(`ArrivalWatcher [${messageId}]: Requesting quick scan from Navidrome...`, 'hermes')
      try {
        const scanStatus = await client.startScan(false)
        log.info(`ArrivalWatcher [${messageId}]: startScan triggered, scanning: ${scanStatus.scanning}`, 'hermes')
      } catch (err) {
        log.error(`ArrivalWatcher [${messageId}]: startScan failed: ${String(err)}`, 'hermes')
      }

      // Poll getScanStatus() every 2s until scanning == false (max 120s)
      log.info(`ArrivalWatcher [${messageId}]: Polling Navidrome getScanStatus() every 2s (max 120s)...`, 'hermes')
      const scanDeadline = Date.now() + 120_000
      await new Promise((r) => setTimeout(r, 1000))

      while (Date.now() < scanDeadline) {
        if (signal.aborted) return
        try {
          const status = await client.getScanStatus()
          if (!status.scanning) {
            log.info(`ArrivalWatcher [${messageId}]: Navidrome scan finished`, 'hermes')
            break
          }
        } catch (err) {
          log.error(`ArrivalWatcher [${messageId}]: getScanStatus failed: ${String(err)}`, 'hermes')
        }
        await new Promise((r) => setTimeout(r, 2000))
      }
    } else {
      log.error(`ArrivalWatcher [${messageId}]: No SubsonicClient available for startScan`, 'hermes')
    }

    if (signal.aborted) return

    // Retry loop: every 5s up to 180s total
    const totalTimeoutMs = 180_000
    while (Date.now() - startTime < totalTimeoutMs) {
      if (signal.aborted) return

      log.info(`ArrivalWatcher [${messageId}]: Syncing local library...`, 'hermes')
      const syncEngine = getSyncEngine()
      if (syncEngine) {
        try {
          await syncEngine.sync(true)
        } catch (err) {
          log.error(`ArrivalWatcher [${messageId}]: sync failed: ${String(err)}`, 'hermes')
        }
      }

      if (signal.aborted) return

      // Match each remaining track against local DB
      for (const track of [...remainingTracks]) {
        if (signal.aborted) return
        log.info(`ArrivalWatcher [${messageId}]: Matching track '${track.title}' by '${track.artist}' in local DB...`, 'hermes')

        let matchedSong: Song | undefined
        const candidates = await songLookup.findCandidates(track.title)
        matchedSong = candidates.find((c) => matchesTrack(track, c))

        // If no DB match, fallback to server client.search3
        const liveClient = useApp.getState().client
        if (!matchedSong && liveClient) {
          log.info(`ArrivalWatcher [${messageId}]: No local DB match for '${track.title}'. Searching server search3...`, 'hermes')
          try {
            const searchResult = await liveClient.search3(track.title, { songCount: 10 })
            const serverSongs = searchResult.song ?? []
            const serverMatch = serverSongs.find((s) => matchesTrack(track, s))

            if (serverMatch) {
              log.info(`ArrivalWatcher [${messageId}]: Found on server: '${serverMatch.title}' (${serverMatch.id}). Forcing sync...`, 'hermes')
              if (syncEngine) {
                await syncEngine.sync(true)
              }
              const reCandidates = await songLookup.findCandidates(track.title, serverMatch.id)
              matchedSong = reCandidates.find((c) => matchesTrack(track, c))
            }
          } catch (err) {
            log.error(`ArrivalWatcher [${messageId}]: Server search3 failed: ${String(err)}`, 'hermes')
          }
        }

        if (matchedSong) {
          log.info(`ArrivalWatcher [${messageId}]: Matched '${matchedSong.title}' (${matchedSong.id}) successfully`, 'hermes')
          remainingTracks = remainingTracks.filter((t) => t.id !== track.id)
          this.appendMatchedSong(conversationId, messageId, matchedSong)
          toast(`Added ${matchedSong.title} to your library`, 'info')
        }
      }

      if (remainingTracks.length === 0) {
        log.info(`ArrivalWatcher [${messageId}]: All tracks matched successfully`, 'hermes')
        this.setImportStatus(messageId, undefined)
        this.removePendingWatch(messageId)
        this.activeControllers.delete(messageId)
        return
      }

      // If more than 30s have passed, update status to "Still scanning…"
      if (Date.now() - startTime > 30_000) {
        this.setImportStatus(messageId, 'Still scanning…')
      }

      log.info(`ArrivalWatcher [${messageId}]: ${remainingTracks.length} track(s) remaining. Sleeping 5s before next retry...`, 'hermes')
      await new Promise((r) => setTimeout(r, 5000))
    }

    // Timeout reached
    if (remainingTracks.length > 0) {
      log.info(`ArrivalWatcher [${messageId}]: Timed out after 3 minutes with ${remainingTracks.length} track(s) missing`, 'hermes')
      this.setImportStatus(messageId, 'Not found yet')
      this.removePendingWatch(messageId)
      this.activeControllers.delete(messageId)
    }
  }

  async resumePendingWatches(): Promise<void> {
    const pending = this.loadPendingWatches()
    if (pending.length === 0) return

    log.info(`ArrivalWatcher: Checking ${pending.length} pending watch(es)...`, 'hermes')

    for (const item of pending) {
      if (this.activeControllers.has(item.messageId)) continue

      const elapsed = Date.now() - new Date(item.startedAt).getTime()
      if (elapsed >= 180_000) {
        log.info(`ArrivalWatcher: Watch for message ${item.messageId} timed out while inactive`, 'hermes')
        this.setImportStatus(item.messageId, 'Not found yet')
        this.removePendingWatch(item.messageId)
        continue
      }

      log.info(`ArrivalWatcher: Resuming pending watch for message ${item.messageId}`, 'hermes')
      this.watch(item.conversationId, item.messageId, item.tracks, item.startedAt)
    }
  }
}

export const arrivalWatcher = new ArrivalWatcher()

// Resume pending watches on startup
void arrivalWatcher.resumePendingWatches()
