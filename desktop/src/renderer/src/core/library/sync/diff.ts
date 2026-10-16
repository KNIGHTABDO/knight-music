import type { Album, Artist, Genre, Playlist, RadioStation, ReplayGain, Song } from '../../api/models'

/**
 * Dates round-trip through SQLite with millisecond precision; compare with tolerant timestamp diff.
 */
export function sameInstant(a?: string | null, b?: string | null): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  if (a === b) return true
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  if (isNaN(ta) || isNaN(tb)) return a === b
  return Math.abs(ta - tb) < 100
}

/** Small tolerance comparison for floating point values (ReplayGain). */
export function sameDouble(a?: number | null, b?: number | null, tolerance = 0.0001): boolean {
  if (a == null && b == null) return true
  if (a == null || b == null) return false
  return Math.abs(a - b) < tolerance
}

export function sameReplayGain(
  a?: ReplayGain | string | null,
  b?: ReplayGain | string | null
): boolean {
  const parseRg = (v?: ReplayGain | string | null): ReplayGain | null => {
    if (!v) return null
    if (typeof v === 'string') {
      try {
        return JSON.parse(v) as ReplayGain
      } catch {
        return null
      }
    }
    return v
  }
  const ra = parseRg(a)
  const rb = parseRg(b)
  if (!ra && !rb) return true
  if (!ra || !rb) return false
  return (
    sameDouble(ra.trackGain, rb.trackGain) &&
    sameDouble(ra.albumGain, rb.albumGain) &&
    sameDouble(ra.trackPeak, rb.trackPeak) &&
    sameDouble(ra.albumPeak, rb.albumPeak)
  )
}

export function sameArtist(a: Artist, b: Artist): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    (a.coverArt ?? null) === (b.coverArt ?? null) &&
    (a.artistImageUrl ?? null) === (b.artistImageUrl ?? null) &&
    (a.albumCount ?? null) === (b.albumCount ?? null) &&
    sameInstant(a.starred, b.starred) &&
    (a.sortName ?? null) === (b.sortName ?? null)
  )
}

export function sameAlbum(a: Album, b: Album): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    (a.artist ?? null) === (b.artist ?? null) &&
    (a.artistId ?? null) === (b.artistId ?? null) &&
    (a.coverArt ?? null) === (b.coverArt ?? null) &&
    (a.songCount ?? null) === (b.songCount ?? null) &&
    (a.duration ?? null) === (b.duration ?? null) &&
    (a.playCount ?? null) === (b.playCount ?? null) &&
    sameInstant(a.played, b.played) &&
    sameInstant(a.created, b.created) &&
    sameInstant(a.starred, b.starred) &&
    (a.year ?? null) === (b.year ?? null) &&
    (a.genre ?? null) === (b.genre ?? null) &&
    (a.userRating ?? null) === (b.userRating ?? null) &&
    (a.sortName ?? null) === (b.sortName ?? null) &&
    Boolean(a.isCompilation) === Boolean(b.isCompilation)
  )
}

export function sameSong(a: Song, b: Song): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    (a.album ?? null) === (b.album ?? null) &&
    (a.albumId ?? null) === (b.albumId ?? null) &&
    (a.artist ?? null) === (b.artist ?? null) &&
    (a.artistId ?? null) === (b.artistId ?? null) &&
    (a.track ?? null) === (b.track ?? null) &&
    (a.discNumber ?? null) === (b.discNumber ?? null) &&
    (a.year ?? null) === (b.year ?? null) &&
    (a.genre ?? null) === (b.genre ?? null) &&
    (a.coverArt ?? null) === (b.coverArt ?? null) &&
    (a.size ?? null) === (b.size ?? null) &&
    (a.contentType ?? null) === (b.contentType ?? null) &&
    (a.suffix ?? null) === (b.suffix ?? null) &&
    (a.duration ?? null) === (b.duration ?? null) &&
    (a.bitRate ?? null) === (b.bitRate ?? null) &&
    (a.samplingRate ?? null) === (b.samplingRate ?? null) &&
    (a.path ?? null) === (b.path ?? null) &&
    (a.playCount ?? null) === (b.playCount ?? null) &&
    sameInstant(a.played, b.played) &&
    sameInstant(a.created, b.created) &&
    sameInstant(a.starred, b.starred) &&
    (a.userRating ?? null) === (b.userRating ?? null) &&
    (a.bpm ?? null) === (b.bpm ?? null) &&
    (a.comment ?? null) === (b.comment ?? null) &&
    (a.sortName ?? null) === (b.sortName ?? null) &&
    (a.displayComposer ?? null) === (b.displayComposer ?? null) &&
    sameReplayGain(a.replayGain, b.replayGain)
  )
}

export function samePlaylist(a: Playlist, b: Playlist): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    (a.comment ?? null) === (b.comment ?? null) &&
    (a.owner ?? null) === (b.owner ?? null) &&
    Boolean(a.public) === Boolean(b.public) &&
    (a.songCount ?? null) === (b.songCount ?? null) &&
    (a.duration ?? null) === (b.duration ?? null) &&
    sameInstant(a.created, b.created) &&
    sameInstant(a.changed, b.changed) &&
    (a.coverArt ?? null) === (b.coverArt ?? null)
  )
}

export function sameGenre(a: Genre, b: Genre): boolean {
  return (
    a.value === b.value &&
    (a.songCount ?? null) === (b.songCount ?? null) &&
    (a.albumCount ?? null) === (b.albumCount ?? null)
  )
}

export function sameRadioStation(a: RadioStation, b: RadioStation): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.streamUrl === b.streamUrl &&
    (a.homePageUrl ?? null) === (b.homePageUrl ?? null)
  )
}

/**
 * An album is "content-changed" if it is new or its songCount, duration, created, name, artist, coverArt, or year differ.
 * Ignores played, playCount, starred, userRating.
 */
export function isAlbumContentChanged(newAlbum: Album, oldAlbum?: Album): boolean {
  if (!oldAlbum) return true
  return (
    (oldAlbum.songCount ?? null) !== (newAlbum.songCount ?? null) ||
    (oldAlbum.duration ?? null) !== (newAlbum.duration ?? null) ||
    !sameInstant(oldAlbum.created, newAlbum.created) ||
    oldAlbum.name !== newAlbum.name ||
    (oldAlbum.artist ?? null) !== (newAlbum.artist ?? null) ||
    (oldAlbum.coverArt ?? null) !== (newAlbum.coverArt ?? null) ||
    (oldAlbum.year ?? null) !== (newAlbum.year ?? null)
  )
}
