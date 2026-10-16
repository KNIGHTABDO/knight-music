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

export function addPlaybackTransfer(transfer: PlaybackTransfer): void {
  usePlaybackTransfers.setState((state) => {
    const idx = state.transfers.findIndex((t) => t.songId === transfer.songId)
    if (idx >= 0) {
      const updated = [...state.transfers]
      updated[idx] = {
        ...updated[idx],
        ...transfer,
        urgent: transfer.urgent || updated[idx].urgent
      }
      return { transfers: updated }
    }
    return { transfers: [...state.transfers, transfer] }
  })
}

export function updatePlaybackTransferProgress(songId: string, receivedBytes: number, totalBytes: number): void {
  usePlaybackTransfers.setState((state) => {
    const idx = state.transfers.findIndex((t) => t.songId === songId)
    if (idx === -1) return state
    const current = state.transfers[idx]
    if (current.receivedBytes === receivedBytes && current.totalBytes === totalBytes) return state
    const updated = [...state.transfers]
    updated[idx] = {
      ...current,
      receivedBytes,
      totalBytes: totalBytes > 0 ? totalBytes : current.totalBytes
    }
    return { transfers: updated }
  })
}

export function setPlaybackTransferUrgent(songId: string, urgent = true): void {
  usePlaybackTransfers.setState((state) => {
    const idx = state.transfers.findIndex((t) => t.songId === songId)
    if (idx === -1) return state
    const current = state.transfers[idx]
    if (current.urgent === urgent) return state
    const updated = [...state.transfers]
    updated[idx] = { ...current, urgent }
    return { transfers: updated }
  })
}

export function removePlaybackTransfer(songId: string): void {
  usePlaybackTransfers.setState((state) => {
    if (!state.transfers.some((t) => t.songId === songId)) return state
    return {
      transfers: state.transfers.filter((t) => t.songId !== songId)
    }
  })
}
