const NOISY = 'deluxe|remaster|edition|version|expanded|anniversary|bonus|explicit|clean|special|collector|mono|stereo|feat|ft\\.|with '

/**
 * Strips noise from album titles, matching HLSArtwork.cleanAlbumName from Swift:
 * "Parachutes (Deluxe Edition) [Remastered] - Single" -> "Parachutes"
 */
export function cleanAlbumName(name: string): string {
  let s = name
  s = s.replace(/\s*\[[^\]]*\]/g, '')
  const noisyPattern = new RegExp(`\\s*\\((?=[^)]*(?:${NOISY}))[^)]*\\)`, 'gi')
  s = s.replace(noisyPattern, '')
  s = s.replace(/\s+[-–—]\s+(single|ep|deluxe.*|remaster.*|.*edition|.*version)$/i, '')
  s = s.replace(/\s+(feat\.|ft\.|featuring)\s.*$/i, '')
  const trimmed = s.trim()
  return trimmed || name
}

/**
 * Returns candidate artist strings for search, matching HLSArtwork.artistCandidates from Swift:
 * First artist ("A feat. B", "A; B", "A & B" -> "A"), then full string if different.
 */
export function artistCandidates(artist: string): string[] {
  const full = artist.trim()
  const pattern = /\s*(;|,|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\s&\s|\sx\s|\swith\s).*$/i
  const first = full.replace(pattern, '').trim()
  const out: string[] = []
  if (first) out.push(first)
  if (full && full !== first) out.push(full)
  return out
}

/**
 * Normalizes an albumId into a safe disk filename, matching AnimatedArtworkStore.safeAlbumId from Swift.
 */
export function safeAlbumId(albumId: string): string {
  return albumId.replace(/[^a-zA-Z0-9_-]/g, '_')
}
