// Domain models, ported from KnightMusic/Core/API/Models.swift. They match OpenSubsonic JSON (Navidrome)
// and the columns of the local SQLite mirror. Dates are ISO-8601 strings (as sent by the server).

export interface Artist {
  id: string
  name: string
  coverArt?: string | null
  artistImageUrl?: string | null
  albumCount?: number | null
  starred?: string | null
  sortName?: string | null
}

export interface Album {
  id: string
  name: string
  artist?: string | null
  artistId?: string | null
  coverArt?: string | null
  songCount?: number | null
  duration?: number | null
  playCount?: number | null
  played?: string | null
  created?: string | null
  starred?: string | null
  year?: number | null
  genre?: string | null
  userRating?: number | null
  sortName?: string | null
  isCompilation?: boolean | number | null
}

export interface ReplayGain {
  trackGain?: number
  albumGain?: number
  trackPeak?: number
  albumPeak?: number
}

export interface Song {
  id: string
  title: string
  album?: string | null
  albumId?: string | null
  artist?: string | null
  artistId?: string | null
  track?: number | null
  discNumber?: number | null
  year?: number | null
  genre?: string | null
  coverArt?: string | null
  size?: number | null
  contentType?: string | null
  suffix?: string | null
  duration?: number | null
  bitRate?: number | null
  samplingRate?: number | null
  path?: string | null
  playCount?: number | null
  played?: string | null
  created?: string | null
  starred?: string | null
  userRating?: number | null
  bpm?: number | null
  comment?: string | null
  sortName?: string | null
  displayComposer?: string | null
  replayGain?: ReplayGain | string | null
}

export interface Playlist {
  id: string
  name: string
  comment?: string | null
  owner?: string | null
  public?: boolean | number | null
  songCount?: number | null
  duration?: number | null
  created?: string | null
  changed?: string | null
  coverArt?: string | null
}

export interface Genre {
  value: string
  songCount?: number | null
  albumCount?: number | null
}

export interface RadioStation {
  id: string
  name: string
  streamUrl: string
  homePageUrl?: string | null
}

export interface StructuredLyrics {
  lang?: string
  synced: boolean
  displayArtist?: string
  displayTitle?: string
  offset?: number
  line: { start?: number; value: string }[]
}

export interface ScanStatus {
  scanning: boolean
  count?: number
  folderCount?: number
  lastScan?: string
}

export interface ArtistInfo {
  biography?: string
  musicBrainzId?: string
  lastFmUrl?: string
  smallImageUrl?: string
  mediumImageUrl?: string
  largeImageUrl?: string
  similarArtist?: Artist[]
}

export interface LibraryItems {
  artist: Artist[]
  album: Album[]
  song: Song[]
}

export interface PlayQueueState {
  entry: Song[]
  current?: string
  position?: number
}

export interface UserInfo {
  username: string
  adminRole?: boolean
  streamRole?: boolean
  downloadRole?: boolean
}

export interface OpenSubsonicExtension {
  name: string
  versions: number[]
}

/** Where the playing audio comes from ("Streaming • MP3 • 249 kbps"). */
export type AudioSource = 'streaming' | 'cached' | 'downloaded' | 'radio'

export type AlbumListType =
  | 'random'
  | 'newest'
  | 'highest'
  | 'frequent'
  | 'recent'
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'starred'
  | 'byYear'
  | 'byGenre'
