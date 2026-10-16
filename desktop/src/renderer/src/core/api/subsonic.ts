import SparkMD5 from 'spark-md5'
import type {
  Album,
  AlbumListType,
  Artist,
  ArtistInfo,
  Genre,
  LibraryItems,
  OpenSubsonicExtension,
  Playlist,
  PlayQueueState,
  RadioStation,
  ScanStatus,
  Song,
  StructuredLyrics,
  UserInfo
} from './models'
import { log } from '../support/log'

export type SubsonicErrorKind = 'transport' | 'server' | 'decoding' | 'http' | 'invalidURL' | 'noReachableServer' | 'cancelled'

export class SubsonicError extends Error {
  constructor(
    readonly kind: SubsonicErrorKind,
    message: string,
    readonly code?: number
  ) {
    super(message)
  }

  static server(code: number, message: string): SubsonicError {
    return new SubsonicError('server', code === 40 || code === 41 ? 'Wrong username or password.' : `Server error ${code}: ${message}`, code)
  }
}

type Value = string | number | boolean | undefined | null
type Params = [string, Value][]

/** Navidrome sends "0001-01-01T00:00:00Z" for "never"; treat it as absent. */
function realDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw.startsWith('0001-')) return null
  return raw
}

const cleanSong = (s: Song): Song => ({ ...s, played: realDate(s.played), created: realDate(s.created), starred: realDate(s.starred) })
const cleanAlbum = (a: Album & { title?: string }): Album => ({
  ...a,
  name: a.name ?? a.title ?? '',
  played: realDate(a.played),
  created: realDate(a.created),
  starred: realDate(a.starred)
})
const cleanArtist = (a: Artist): Artist => ({ ...a, starred: realDate(a.starred) })
const cleanPlaylist = (p: Playlist): Playlist => ({ ...p, created: realDate(p.created), changed: realDate(p.changed) })

const items = (r: { artist?: Artist[]; album?: Album[]; song?: Song[] } | undefined): LibraryItems => ({
  artist: (r?.artist ?? []).map(cleanArtist),
  album: (r?.album ?? []).map(cleanAlbum),
  song: (r?.song ?? []).map(cleanSong)
})

const SALT_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** OpenSubsonic client (Navidrome 0.5x+): token auth, JSON. Port of SubsonicClient.swift. */
export class SubsonicClient {
  static readonly apiVersion = '1.16.1'
  static readonly clientName = 'KnightMusic'
  private extensionNames = new Set<string>()

  constructor(
    readonly baseURL: string,
    readonly username: string,
    private readonly password: string,
    private readonly options: { timeoutMs?: number; maxAttempts?: number; onTransportError?: () => void } = {}
  ) {
    this.baseURL = baseURL.replace(/\/+$/, '')
  }

  // MARK: URL builders (fresh auth params on every call)

  streamURL(songId: string, maxBitRate?: number, format?: string, timeOffset?: number): string {
    return this.makeURL('stream', [
      ['id', songId],
      ['maxBitRate', maxBitRate && maxBitRate > 0 ? maxBitRate : undefined],
      ['format', format || undefined],
      ['timeOffset', timeOffset && timeOffset > 0 ? timeOffset : undefined]
    ])
  }

  downloadURL(songId: string): string {
    return this.makeURL('download', [['id', songId]])
  }

  /** Cover URLs omit the random salt so the browser cache can reuse them across renders. */
  coverArtURL(id: string, size?: number): string {
    return this.makeURL('getCoverArt', [['id', id], ['size', size && size > 0 ? size : undefined]], true)
  }

  /** AutoMix service: same origin under /automix behind a proxy, or port 4534 on a direct LAN address. */
  autoMixURL(path: string, params: Params = []): string {
    const u = new URL(this.baseURL)
    if (u.port && u.port !== '443') u.port = '4534'
    u.pathname = '/automix/v1/' + path
    u.search = encodeQuery([...this.authItems(), ...params])
    return u.toString()
  }

  hasExtension(name: string): boolean {
    return this.extensionNames.has(name)
  }

  // MARK: System

  async ping(): Promise<void> {
    await this.perform('ping')
  }

  async getOpenSubsonicExtensions(): Promise<OpenSubsonicExtension[]> {
    const r = await this.perform<{ openSubsonicExtensions?: OpenSubsonicExtension[] }>('getOpenSubsonicExtensions')
    const list = r.openSubsonicExtensions ?? []
    this.extensionNames = new Set(list.map((e) => e.name))
    return list
  }

  async getScanStatus(): Promise<ScanStatus> {
    const r = await this.perform<{ scanStatus?: ScanStatus }>('getScanStatus')
    return r.scanStatus ?? { scanning: false }
  }

  async startScan(fullScan = false): Promise<ScanStatus> {
    const r = await this.perform<{ scanStatus?: ScanStatus }>('startScan', [['fullScan', fullScan ? true : undefined]], false)
    return r.scanStatus ?? { scanning: true }
  }

  async getUser(username: string): Promise<UserInfo> {
    const r = await this.perform<{ user?: UserInfo }>('getUser', [['username', username]])
    if (!r.user) throw SubsonicError.server(70, 'User not found')
    return r.user
  }

  // MARK: Browsing

  async getArtists(): Promise<Artist[]> {
    const r = await this.perform<{ artists?: { index?: { artist?: Artist[] }[] } }>('getArtists')
    return (r.artists?.index ?? []).flatMap((i) => i.artist ?? []).map(cleanArtist)
  }

  async getArtist(id: string): Promise<[Artist, Album[]]> {
    const r = await this.perform<{ artist?: Artist & { album?: Album[] } }>('getArtist', [['id', id]])
    if (!r.artist) throw SubsonicError.server(70, 'Artist not found')
    const { album, ...artist } = r.artist
    return [cleanArtist(artist), (album ?? []).map(cleanAlbum)]
  }

  async getArtistInfo2(id: string, count = 20): Promise<ArtistInfo> {
    const r = await this.perform<{ artistInfo2?: ArtistInfo }>('getArtistInfo2', [['id', id], ['count', count]])
    return r.artistInfo2 ?? {}
  }

  async getTopSongs(artistName: string, count = 20): Promise<Song[]> {
    const r = await this.perform<{ topSongs?: { song?: Song[] } }>('getTopSongs', [['artist', artistName], ['count', count]])
    return (r.topSongs?.song ?? []).map(cleanSong)
  }

  async getAlbum(id: string): Promise<[Album, Song[]]> {
    const r = await this.perform<{ album?: Album & { song?: Song[] } }>('getAlbum', [['id', id]])
    if (!r.album) throw SubsonicError.server(70, 'Album not found')
    const { song, ...album } = r.album
    return [cleanAlbum(album), (song ?? []).map(cleanSong)]
  }

  async getAlbumList2(type: AlbumListType, size = 50, offset = 0, genre?: string, fromYear?: number, toYear?: number): Promise<Album[]> {
    const r = await this.perform<{ albumList2?: { album?: Album[] } }>('getAlbumList2', [
      ['type', type],
      ['size', Math.min(size, 500)],
      ['offset', offset],
      ['genre', genre],
      ['fromYear', fromYear],
      ['toYear', toYear]
    ])
    return (r.albumList2?.album ?? []).map(cleanAlbum)
  }

  async getRandomSongs(size = 50, genre?: string): Promise<Song[]> {
    const r = await this.perform<{ randomSongs?: { song?: Song[] } }>('getRandomSongs', [['size', size], ['genre', genre]])
    return (r.randomSongs?.song ?? []).map(cleanSong)
  }

  async getSongsByGenre(genre: string, count = 100, offset = 0): Promise<Song[]> {
    const r = await this.perform<{ songsByGenre?: { song?: Song[] } }>('getSongsByGenre', [['genre', genre], ['count', count], ['offset', offset]])
    return (r.songsByGenre?.song ?? []).map(cleanSong)
  }

  async getGenres(): Promise<Genre[]> {
    const r = await this.perform<{ genres?: { genre?: Genre[] } }>('getGenres')
    return r.genres?.genre ?? []
  }

  async getStarred2(): Promise<LibraryItems> {
    const r = await this.perform<{ starred2?: Parameters<typeof items>[0] }>('getStarred2')
    return items(r.starred2)
  }

  /** Navidrome accepts query "" to page through the entire library. */
  async search3(
    query: string,
    o: { artistCount?: number; artistOffset?: number; albumCount?: number; albumOffset?: number; songCount?: number; songOffset?: number } = {}
  ): Promise<LibraryItems> {
    const r = await this.perform<{ searchResult3?: Parameters<typeof items>[0] }>('search3', [
      ['query', query],
      ['artistCount', o.artistCount ?? 20],
      ['artistOffset', o.artistOffset ?? 0],
      ['albumCount', o.albumCount ?? 20],
      ['albumOffset', o.albumOffset ?? 0],
      ['songCount', o.songCount ?? 20],
      ['songOffset', o.songOffset ?? 0]
    ])
    return items(r.searchResult3)
  }

  async getSimilarSongs2(id: string, count = 50): Promise<Song[]> {
    const r = await this.perform<{ similarSongs2?: { song?: Song[] } }>('getSimilarSongs2', [['id', id], ['count', count]])
    return (r.similarSongs2?.song ?? []).map(cleanSong)
  }

  async getInternetRadioStations(): Promise<RadioStation[]> {
    const r = await this.perform<{ internetRadioStations?: { internetRadioStation?: RadioStation[] } }>('getInternetRadioStations')
    return r.internetRadioStations?.internetRadioStation ?? []
  }

  async createInternetRadioStation(o: { streamUrl: string; name: string; homepageUrl?: string }): Promise<void> {
    await this.perform('createInternetRadioStation', [['streamUrl', o.streamUrl], ['name', o.name], ['homepageUrl', o.homepageUrl]], false)
  }

  async updateInternetRadioStation(o: { id: string; streamUrl: string; name: string; homepageUrl?: string }): Promise<void> {
    await this.perform(
      'updateInternetRadioStation',
      [['id', o.id], ['streamUrl', o.streamUrl], ['name', o.name], ['homepageUrl', o.homepageUrl]],
      false
    )
  }

  async deleteInternetRadioStation(id: string): Promise<void> {
    await this.perform('deleteInternetRadioStation', [['id', id]], false)
  }

  async getLyricsBySongId(id: string): Promise<StructuredLyrics[]> {
    const r = await this.perform<{ lyricsList?: { structuredLyrics?: StructuredLyrics[] } }>('getLyricsBySongId', [['id', id]])
    return r.lyricsList?.structuredLyrics ?? []
  }

  // MARK: Playlists

  async getPlaylists(): Promise<Playlist[]> {
    const r = await this.perform<{ playlists?: { playlist?: Playlist[] } }>('getPlaylists')
    return (r.playlists?.playlist ?? []).map(cleanPlaylist)
  }

  async getPlaylist(id: string): Promise<[Playlist, Song[]]> {
    const r = await this.perform<{ playlist?: Playlist & { entry?: Song[] } }>('getPlaylist', [['id', id]])
    if (!r.playlist) throw SubsonicError.server(70, 'Playlist not found')
    const { entry, ...playlist } = r.playlist
    return [cleanPlaylist(playlist), (entry ?? []).map(cleanSong)]
  }

  async createPlaylist(name: string, songIds: string[] = []): Promise<[Playlist, Song[]]> {
    const r = await this.perform<{ playlist?: Playlist & { entry?: Song[] } }>(
      'createPlaylist',
      [['name', name], ...songIds.map((id): [string, Value] => ['songId', id])],
      false
    )
    if (!r.playlist) throw SubsonicError.server(0, 'Playlist was not created')
    const { entry, ...playlist } = r.playlist
    return [cleanPlaylist(playlist), (entry ?? []).map(cleanSong)]
  }

  /** Replaces a playlist's songs in the given order (createPlaylist with playlistId overwrites the entries). */
  async replacePlaylistSongs(playlistId: string, songIds: string[]): Promise<void> {
    await this.perform('createPlaylist', [['playlistId', playlistId], ...songIds.map((id): [string, Value] => ['songId', id])], false)
  }

  async updatePlaylist(
    id: string,
    o: { name?: string; comment?: string; isPublic?: boolean; songIdsToAdd?: string[]; songIndexesToRemove?: number[] }
  ): Promise<void> {
    await this.perform(
      'updatePlaylist',
      [
        ['playlistId', id],
        ['name', o.name],
        ['comment', o.comment],
        ['public', o.isPublic],
        ...(o.songIdsToAdd ?? []).map((s): [string, Value] => ['songIdToAdd', s]),
        ...(o.songIndexesToRemove ?? []).map((i): [string, Value] => ['songIndexToRemove', i])
      ],
      false
    )
  }

  async deletePlaylist(id: string): Promise<void> {
    await this.perform('deletePlaylist', [['id', id]], false)
  }

  // MARK: Annotation

  async star(o: { id?: string; albumId?: string; artistId?: string }): Promise<void> {
    await this.perform('star', [['id', o.id], ['albumId', o.albumId], ['artistId', o.artistId]])
  }

  async unstar(o: { id?: string; albumId?: string; artistId?: string }): Promise<void> {
    await this.perform('unstar', [['id', o.id], ['albumId', o.albumId], ['artistId', o.artistId]])
  }

  async setRating(id: string, rating: number): Promise<void> {
    await this.perform('setRating', [['id', id], ['rating', rating]])
  }

  async scrobble(id: string, time?: Date, submission = true): Promise<void> {
    await this.perform('scrobble', [['id', id], ['time', time ? time.getTime() : undefined], ['submission', submission]], false)
  }

  // MARK: Play queue

  async getPlayQueue(): Promise<PlayQueueState | undefined> {
    const r = await this.perform<{ playQueue?: { entry?: Song[]; current?: string; position?: number } }>('getPlayQueue')
    if (!r.playQueue) return undefined
    return { entry: (r.playQueue.entry ?? []).map(cleanSong), current: r.playQueue.current, position: r.playQueue.position }
  }

  async savePlayQueue(ids: string[], current: string | undefined, positionMs: number): Promise<void> {
    await this.perform(
      'savePlayQueue',
      [...ids.map((id): [string, Value] => ['id', id]), ['current', current], ['position', positionMs]],
      false
    )
  }

  // MARK: Transport

  private authItems(stableSalt = false): Params {
    const salt = stableSalt ? 'kmcover01' : randomSalt()
    return [
      ['u', this.username],
      ['t', SparkMD5.hash(this.password + salt)],
      ['s', salt],
      ['v', SubsonicClient.apiVersion],
      ['c', SubsonicClient.clientName],
      ['f', 'json']
    ]
  }

  private endpointURL(endpoint: string): string {
    return `${this.baseURL}/rest/${endpoint}`
  }

  private makeURL(endpoint: string, params: Params, stableSalt = false): string {
    return `${this.endpointURL(endpoint)}?${encodeQuery([...this.authItems(stableSalt), ...params])}`
  }

  private async perform<T = Record<string, never>>(endpoint: string, params: Params = [], idempotent = true): Promise<T> {
    const query = encodeQuery([...this.authItems(), ...params])
    const usePost = query.length > 1800
    const url = usePost ? this.endpointURL(endpoint) : `${this.endpointURL(endpoint)}?${query}`
    const attempts = idempotent ? Math.max(1, this.options.maxAttempts ?? 2) : 1
    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 15000)
      try {
        const response = await fetch(url, {
          method: usePost ? 'POST' : 'GET',
          headers: usePost ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', Accept: 'application/json' } : { Accept: 'application/json' },
          body: usePost ? query : undefined,
          signal: controller.signal,
          cache: 'no-store'
        })
        return await decode<T>(response, endpoint)
      } catch (e) {
        if (e instanceof SubsonicError) throw e
        lastError = e
        log.error(`${endpoint} attempt ${attempt}/${attempts} failed: ${String(e)}`, 'api')
        if (attempt < attempts) await new Promise((r) => setTimeout(r, 400 * attempt))
      } finally {
        clearTimeout(timer)
      }
    }
    this.options.onTransportError?.()
    const timedOut = lastError instanceof DOMException && lastError.name === 'AbortError'
    throw new SubsonicError('transport', timedOut ? 'The server did not respond in time.' : `Could not reach the server (${String(lastError)}).`)
  }
}

async function decode<T>(response: Response, endpoint: string): Promise<T> {
  let body: { 'subsonic-response'?: Record<string, unknown> & { status?: string; error?: { code?: number; message?: string } } }
  try {
    body = await response.json()
  } catch (e) {
    if (!response.ok) throw new SubsonicError('http', `The server answered with HTTP ${response.status}.`)
    log.error(`${endpoint} decoding failed: ${String(e)}`, 'api')
    throw new SubsonicError('decoding', 'The server sent a response Knight Music could not understand.')
  }
  const envelope = body['subsonic-response']
  if (!envelope) throw new SubsonicError('decoding', 'The server sent a response Knight Music could not understand.')
  if (envelope.status !== 'ok') throw SubsonicError.server(envelope.error?.code ?? 0, envelope.error?.message ?? 'Request failed')
  return envelope as T
}

function randomSalt(length = 12): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => SALT_ALPHABET[b % SALT_ALPHABET.length]).join('')
}

/** RFC 3986 encoding (escapes "+" and "&" inside values too). Skips undefined/null values. */
export function encodeQuery(params: Params): string {
  return params
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`)
    .join('&')
}
