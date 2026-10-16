// STUB — owned by d-library. Replace entirely; keep these exported names/signatures.
import type { Song } from '@/core/api/models'

export interface SongMenuOptions {
  /** Set when the song is shown in the play queue (adds Remove from Queue). */
  queueIndex?: number
  playlistId?: string
}

/** Opens the song actions menu (SongActionsMenu.swift) at the pointer: right-click rows or click •••. */
export function openSongMenu(event: React.MouseEvent, song: Song, options: SongMenuOptions = {}): void {
  void event
  void song
  void options
}

/** Renders the open menu. Mounted once in Shell. */
export function SongMenuHost() {
  return null
}
