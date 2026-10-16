// Audio graph: Web Audio routing with dual decks for gapless playback and AutoMix transitions.
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'

export interface Decks {
  active: HTMLAudioElement
  idle: HTMLAudioElement
  context: AudioContext
  masterGain: GainNode
  deckGain: (el: HTMLAudioElement) => GainNode
  mixGain: (el: HTMLAudioElement) => GainNode
  hpf: (el: HTMLAudioElement) => BiquadFilterNode
  lpf: (el: HTMLAudioElement) => BiquadFilterNode
}

let context: AudioContext | undefined
let masterGain: GainNode | undefined

const audioA = new Audio()
audioA.crossOrigin = 'anonymous'
audioA.preload = 'auto'
audioA.preservesPitch = true

const audioB = new Audio()
audioB.crossOrigin = 'anonymous'
audioB.preload = 'auto'
audioB.preservesPitch = true

let gainA: GainNode | undefined
let gainB: GainNode | undefined

let mixGainA: GainNode | undefined
let mixGainB: GainNode | undefined

let hpfA: BiquadFilterNode | undefined
let hpfB: BiquadFilterNode | undefined

let lpfA: BiquadFilterNode | undefined
let lpfB: BiquadFilterNode | undefined

let activeDeckKey: 'A' | 'B' = 'A'

export function initAudioGraph(): { context: AudioContext; masterGain: GainNode } {
  if (context && masterGain) {
    return { context, masterGain }
  }

  const ctx = new AudioContext({ latencyHint: 'playback' })
  context = ctx

  const master = ctx.createGain()
  masterGain = master

  // Deck A: source -> hpf -> lpf -> mixGain -> deckGain(replayGain) -> master
  const sourceA = ctx.createMediaElementSource(audioA)
  hpfA = ctx.createBiquadFilter()
  hpfA.type = 'highpass'
  hpfA.Q.value = 0.7071
  hpfA.frequency.value = 20

  lpfA = ctx.createBiquadFilter()
  lpfA.type = 'lowpass'
  lpfA.Q.value = 0.7071
  lpfA.frequency.value = 20000

  mixGainA = ctx.createGain()
  mixGainA.gain.value = 1

  gainA = ctx.createGain()
  gainA.gain.value = 1

  sourceA
    .connect(hpfA)
    .connect(lpfA)
    .connect(mixGainA)
    .connect(gainA)
    .connect(master)

  // Deck B: source -> hpf -> lpf -> mixGain -> deckGain(replayGain) -> master
  const sourceB = ctx.createMediaElementSource(audioB)
  hpfB = ctx.createBiquadFilter()
  hpfB.type = 'highpass'
  hpfB.Q.value = 0.7071
  hpfB.frequency.value = 20

  lpfB = ctx.createBiquadFilter()
  lpfB.type = 'lowpass'
  lpfB.Q.value = 0.7071
  lpfB.frequency.value = 20000

  mixGainB = ctx.createGain()
  mixGainB.gain.value = 1

  gainB = ctx.createGain()
  gainB.gain.value = 1

  sourceB
    .connect(hpfB)
    .connect(lpfB)
    .connect(mixGainB)
    .connect(gainB)
    .connect(master)

  master.connect(ctx.destination)

  audioA.preservesPitch = true
  audioB.preservesPitch = true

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

export function getDeckMixGainNode(el: HTMLAudioElement): GainNode {
  initAudioGraph()
  return el === audioA ? mixGainA! : mixGainB!
}

export function getDeckHpfNode(el: HTMLAudioElement): BiquadFilterNode {
  initAudioGraph()
  return el === audioA ? hpfA! : hpfB!
}

export function getDeckLpfNode(el: HTMLAudioElement): BiquadFilterNode {
  initAudioGraph()
  return el === audioA ? lpfA! : lpfB!
}

export function resetDeckAutoMix(el: HTMLAudioElement): void {
  initAudioGraph()
  if (!context) return
  const now = context.currentTime
  const mg = getDeckMixGainNode(el)
  const hp = getDeckHpfNode(el)
  const lp = getDeckLpfNode(el)

  try {
    mg.gain.cancelScheduledValues(now)
    mg.gain.setValueAtTime(1, now)

    hp.frequency.cancelScheduledValues(now)
    hp.frequency.setValueAtTime(20, now)

    lp.frequency.cancelScheduledValues(now)
    lp.frequency.setValueAtTime(20000, now)
  } catch {
    mg.gain.value = 1
    hp.frequency.value = 20
    lp.frequency.value = 20000
  }

  el.playbackRate = 1
  el.preservesPitch = true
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
    deckGain: (el: HTMLAudioElement) => getDeckGainNode(el),
    mixGain: (el: HTMLAudioElement) => getDeckMixGainNode(el),
    hpf: (el: HTMLAudioElement) => getDeckHpfNode(el),
    lpf: (el: HTMLAudioElement) => getDeckLpfNode(el)
  }
}
