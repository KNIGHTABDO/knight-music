import { create } from 'zustand'

/**
 * Background "saving for playback" transfers (stream cache prefetch, AutoMix pre-roll), shown by the
 * shell's transfers pill next to user downloads. Fed by the stream cache; read by the UI.
 */
export interface PlaybackTransfer {
  songId: string
  title: string
  artist?: string
  receivedBytes: number
  totalBytes: number
  /** True when AutoMix needs this file before an upcoming transition. */
  urgent: boolean
}

export const usePlaybackTransfers = create<{ transfers: PlaybackTransfer[] }>(() => ({ transfers: [] }))
