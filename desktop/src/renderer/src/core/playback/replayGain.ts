import type { Song, ReplayGain } from '../api/models'
import type { ReplayGainMode } from '../support/settings'

export function parseReplayGain(raw: unknown): ReplayGain | undefined {
  if (!raw) return undefined
  if (typeof raw === 'object') return raw as ReplayGain
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as ReplayGain
    } catch {
      return undefined
    }
  }
  return undefined
}

/**
 * Calculates per-deck gain multiplier:
 * gain = 10^(gainDb / 20), clamped so peak * gain <= 1.
 */
export function computeReplayGain(song: Song | undefined, mode: ReplayGainMode): number {
  if (!song || mode === 'off') return 1
  const rg = parseReplayGain(song.replayGain)
  if (!rg) return 1

  let gainDb: number | undefined
  let peak: number | undefined

  if (mode === 'album') {
    gainDb = rg.albumGain ?? rg.trackGain
    peak = rg.albumGain !== undefined ? rg.albumPeak : rg.trackPeak
  } else if (mode === 'track') {
    gainDb = rg.trackGain ?? rg.albumGain
    peak = rg.trackGain !== undefined ? rg.trackPeak : rg.albumPeak
  }

  if (gainDb === undefined || !Number.isFinite(gainDb)) return 1

  let linear = Math.pow(10, gainDb / 20)

  if (peak !== undefined && Number.isFinite(peak) && peak > 0) {
    if (linear * peak > 1) {
      linear = 1 / peak
    }
  }

  // Sane bounds clamping
  return Math.min(Math.max(linear, 0.05), 1)
}
