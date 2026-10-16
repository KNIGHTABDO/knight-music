// STUB — owned by d-settings. Replace entirely; keep these exported names/signatures.
import type { Song } from '../api/models'

/** km-file:// URL of a downloaded song, or undefined (synchronous: backed by an in-memory index). */
export function localFileURL(songId: string): string | undefined {
  void songId
  return undefined
}

export const downloads = {
  async download(songs: Song[]): Promise<void> {
    void songs
  },
  async remove(songIds: string[]): Promise<void> {
    void songIds
  }
}
