export interface AddedTrack {
  id: string // "${artist}:${title}:${album}"
  artist: string
  title: string
  album: string
  folder?: string
  playlist?: string
}

export interface KnightAddedParseResult {
  cleanedText: string
  addedTracks: AddedTrack[]
}

/**
 * Parses and strips the LAST ```knight-added ... ``` fenced block from assistant output.
 * Faithful port of KnightAddedParser.swift and notes §5.
 */
export function parseKnightAdded(text: string): KnightAddedParseResult {
  if (!text) {
    return { cleanedText: '', addedTracks: [] }
  }

  const regex = /```knight-added[\s\S]*?```/g
  const matches = [...text.matchAll(regex)]

  if (matches.length === 0) {
    return { cleanedText: text, addedTracks: [] }
  }

  // Always pick the LAST match to avoid catching drafts or quoted blocks
  const lastMatch = matches[matches.length - 1]
  const fullBlock = lastMatch[0]
  const matchIndex = lastMatch.index ?? -1

  if (matchIndex === -1) {
    return { cleanedText: text, addedTracks: [] }
  }

  // Strip leading ```knight-added and trailing ```
  let inner = fullBlock
  if (inner.startsWith('```knight-added')) {
    inner = inner.slice('```knight-added'.length)
  }
  if (inner.endsWith('```')) {
    inner = inner.slice(0, -3)
  }
  inner = inner.trim()

  let addedTracks: AddedTrack[] = []
  if (inner) {
    try {
      const decoded = JSON.parse(inner)
      const rawList = Array.isArray(decoded) ? decoded : [decoded]
      for (const item of rawList) {
        if (item && typeof item === 'object') {
          const artist = String(item.artist ?? '').trim()
          const title = String(item.title ?? '').trim()
          const album = String(item.album ?? '').trim()
          if (title) {
            addedTracks.push({
              id: `${artist}:${title}:${album}`,
              artist,
              title,
              album,
              folder: item.folder ? String(item.folder).trim() : undefined,
              playlist: item.playlist ? String(item.playlist).trim() : undefined
            })
          }
        }
      }
    } catch {
      // Invalid JSON block
    }
  }

  // Remove the block from the text and trim
  const before = text.slice(0, matchIndex)
  const after = text.slice(matchIndex + fullBlock.length)
  const cleanedText = (before + after).trim()

  return { cleanedText, addedTracks }
}
