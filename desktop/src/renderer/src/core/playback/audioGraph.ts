// Audio graph: Web Audio routing with dual decks for gapless playback and AutoMix crossfades.
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'

export interface Decks {
  active: HTMLAudioElement
  idle: HTMLAudioElement
  context: AudioContext
  masterGain: GainNode
  deckGain: (el: HTMLAudioElement) => GainNode
}

let context: AudioContext | undefined
let masterGain: GainNode | undefined

const audioA = new Audio()
audioA.crossOrigin = 'anonymous'
audioA.preload = 'auto'

const audioB = new Audio()
audioB.crossOrigin = 'anonymous'
audioB.preload = 'auto'

let gainA: GainNode | undefined
let gainB: GainNode | undefined

let activeDeckKey: 'A' | 'B' = 'A'

export function initAudioGraph(): { context: AudioContext; masterGain: GainNode } {
  if (context && masterGain) {
    return { context, masterGain }
  }

  const ctx = new AudioContext({ latencyHint: 'playback' })
  context = ctx

  const master = ctx.createGain()
  masterGain = master

  const sourceA = ctx.createMediaElementSource(audioA)
  gainA = ctx.createGain()
  sourceA.connect(gainA).connect(master)

  const sourceB = ctx.createMediaElementSource(audioB)
  gainB = ctx.createGain()
  sourceB.connect(gainB).connect(master)

  master.connect(ctx.destination)

  return { context: ctx, masterGain: master }
}

export function getAudioContext(): AudioContext | undefined {
  return context
}

export function getMasterGain(): GainNode | undefined {
  return masterGain
}

export function getActiveDeck(): HTMLAudioElement {
  return activeDeckKey === 'A' ? audioA : audioB
}

export function getIdleDeck(): HTMLAudioElement {
  return activeDeckKey === 'A' ? audioB : audioA
}

export function getDeckGainNode(el: HTMLAudioElement): GainNode {
  initAudioGraph()
  return el === audioA ? gainA! : gainB!
}

export function swapDecks(): { newActive: HTMLAudioElement; oldActive: HTMLAudioElement } {
  const oldActive = getActiveDeck()
  activeDeckKey = activeDeckKey === 'A' ? 'B' : 'A'
  const newActive = getActiveDeck()
  return { newActive, oldActive }
}

export function isDeckA(el: HTMLAudioElement): boolean {
  return el === audioA
}

export function setMasterVolume(volume: number, fadeFactor = 1): void {
  initAudioGraph()
  if (!masterGain || !context) return
  const clampedVol = Math.min(1, Math.max(0, volume))
  const clampedFade = Math.min(1, Math.max(0, fadeFactor))
  const target = clampedVol * clampedFade
  masterGain.gain.setTargetAtTime(target, context.currentTime, 0.02)
}

export function setDeckGain(el: HTMLAudioElement, gain: number): void {
  initAudioGraph()
  const g = getDeckGainNode(el)
  if (!context) return
  const target = Math.max(0, gain)
  g.gain.setTargetAtTime(target, context.currentTime, 0.02)
}

export async function resumeAudioContext(): Promise<void> {
  initAudioGraph()
  if (context && context.state === 'suspended') {
    await context.resume()
  }
}

export async function setAudioOutputDevice(deviceId: string): Promise<void> {
  initAudioGraph()
  if (!context) return
  try {
    const ctx = context as AudioContext & { setSinkId?: (id: string) => Promise<void> }
    if (typeof ctx.setSinkId === 'function') {
      await ctx.setSinkId(deviceId)
    }
    const aA = audioA as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }
    if (typeof aA.setSinkId === 'function') {
      await aA.setSinkId(deviceId)
    }
    const aB = audioB as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }
    if (typeof aB.setSinkId === 'function') {
      await aB.setSinkId(deviceId)
    }
  } catch (e) {
    log.error(`setSinkId failed: ${errorMessage(e)}`, 'playback')
    throw e
  }
}

/** Exposes the active/idle decks and nodes for AutoMix and diagnostic modules. */
export function getDecks(): Decks {
  const { context: ctx, masterGain: master } = initAudioGraph()
  return {
    active: getActiveDeck(),
    idle: getIdleDeck(),
    context: ctx,
    masterGain: master,
    deckGain: (el: HTMLAudioElement) => getDeckGainNode(el)
  }
}
