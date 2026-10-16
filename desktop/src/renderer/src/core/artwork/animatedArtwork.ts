// STUB — owned by d-artwork. Replace entirely; keep these exported names/signatures.
import type { Song } from '../api/models'

/** Local (km-file://) looping MP4 URLs for a song's album, when animated artwork exists. */
export interface AnimatedArtwork {
  square?: string
  tall?: string
}

export function useAnimatedArtwork(song?: Song): AnimatedArtwork | undefined {
  void song
  return undefined
}
