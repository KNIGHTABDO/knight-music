import type { Song } from '../api/models'

export const SUPPORTED_PLAN_VERSION = 3

export type AutoMixMode = 'beatmatch' | 'crossfade' | 'gapless'

export interface AutoMixDeckPlan {
  /** A: media time when B must start. B: media time B starts playing from. */
  start: number
  /** Deck A only: media time when current song switches to B. */
  handoff?: number
  /** Deck A only: media time when A is silent and is stopped. */
  stop?: number
  /** Playback rate during the overlap (time-stretch, pitch kept). */
  rate?: number
  /** Keyframes [mediaTimeSeconds, rate]. */
  rateRamp?: [number, number][]
  /** Keyframes [mediaTimeSeconds, linearGain (0.0 - 1.0)]. */
  gain: [number, number][]
  /** Keyframes [mediaTimeSeconds, cutoffHz]. */
  hpf: [number, number][]
  /** Keyframes [mediaTimeSeconds, cutoffHz]. */
  lpf: [number, number][]
}

export interface AutoMixPlan {
  version: number
  mode: AutoMixMode
  reason?: string
  from?: string
  to?: string
  /** False while a song is still being analysed (provisional crossfade). */
  final?: boolean
  bars?: number
  a?: AutoMixDeckPlan
  b?: AutoMixDeckPlan
}

export interface AutoMixTrackSummary {
  duration: number
  bpm?: number
  key?: {
    name: string
    camelot: string
  }
  bars: Array<{
    t: number
    db: number
    novelty?: number
  }>
  refDb?: number
}

export interface PlannedMix {
  plan: AutoMixPlan
  from: Song
  to: Song
}

/** Mixable plan: both decks present and internally consistent (port of AutoMixPlan.isMix). */
export function isMix(plan: AutoMixPlan | undefined | null): boolean {
  if (!plan || plan.mode === 'gapless' || !plan.a || !plan.b) return false
  const { a, b } = plan
  if (a.stop === undefined || a.handoff === undefined) return false
  const rates: number[] = [
    a.rate ?? 1,
    b.rate ?? 1,
    ...(a.rateRamp ?? []).map((step) => step[1]),
    ...(b.rateRamp ?? []).map((step) => step[1])
  ]
  return (
    a.start < a.handoff &&
    a.handoff <= a.stop &&
    b.start >= 0 &&
    rates.every((r) => r > 0.8 && r < 1.25)
  )
}
