import { create } from 'zustand'

/** Port of AppSettings.swift (desktop subset). Persisted to localStorage; read with useSettings / settings(). */
export type ReplayGainMode = 'off' | 'track' | 'album'

export interface Settings {
  accentColorHex: string
  /** Streaming quality; 0 = original. Format '' = server default ('raw' when maxBitRate is 0). */
  maxBitRate: number
  format: string
  downloadMaxBitRate: number
  downloadFormat: string
  manualOfflineEnabled: boolean
  streamCacheLimitMB: number
  gaplessEnabled: boolean
  autoMixEnabled: boolean
  replayGainMode: ReplayGainMode
  scrobblingEnabled: boolean
  animatedArtworkEnabled: boolean
  syncPlayQueueWithServer: boolean
  showRatings: boolean
  /** Turns off SVG refraction (html.glass-lite) for slow GPUs. */
  glassLite: boolean
}

const defaults: Settings = {
  accentColorHex: '#FA2D48',
  maxBitRate: 0,
  format: '',
  downloadMaxBitRate: 0,
  downloadFormat: '',
  manualOfflineEnabled: false,
  streamCacheLimitMB: 2048,
  gaplessEnabled: true,
  autoMixEnabled: false,
  replayGainMode: 'off',
  scrobblingEnabled: true,
  animatedArtworkEnabled: true,
  syncPlayQueueWithServer: false,
  showRatings: true,
  glassLite: false
}

function load(): Settings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('settings') ?? '{}') }
  } catch {
    return defaults
  }
}

export const useSettings = create<Settings>(load)
export const settings = (): Settings => useSettings.getState()

export function updateSettings(patch: Partial<Settings>): void {
  useSettings.setState(patch)
  localStorage.setItem('settings', JSON.stringify(useSettings.getState()))
}
