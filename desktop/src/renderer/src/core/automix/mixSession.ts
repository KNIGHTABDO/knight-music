import type { Song } from '../api/models'
import {
  type AutoMixDeckPlan,
  type AutoMixPlan,
  isMix,
  type PlannedMix
} from './plan'
import { autoMixClient } from './autoMixClient'
import {
  getAudioContext,
  getDeckHpfNode,
  getDeckLpfNode,
  getDeckMixGainNode,
  resetDeckAutoMix,
  setDeckGain
} from '../playback/audioGraph'
import { getLocalAudioURL, isSongLocal } from '../playback/sources'
import { streamCache } from '../playback/streamCache'
import { computeReplayGain } from '../playback/replayGain'
import { settings } from '../support/settings'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'
import { scheduleUpcomingPrefetch } from './prefetch'

export type AutoMixPhase = 'idle' | 'planned' | 'preparing' | 'ready' | 'scheduled' | 'mixing' | 'tail'

export interface AutoMixState {
  phase: AutoMixPhase
  plan?: AutoMixPlan
  nextSongId?: string
  note?: string
}

export function evaluateCurve(
  frames: [number, number][] | undefined,
  t: number,
  defaultValue: number,
  logarithmic = false
): number {
  if (!frames || frames.length === 0) return defaultValue
  const sorted = frames.filter((f) => f && f.length >= 2)
  if (sorted.length === 0) return defaultValue
  if (t <= sorted[0][0]) return sorted[0][1]
  if (t >= sorted[sorted.length - 1][0]) return sorted[sorted.length - 1][1]

  let lo = 0
  let hi = sorted.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (sorted[mid][0] <= t) lo = mid
    else hi = mid
  }

  const t0 = sorted[lo][0]
  const t1 = sorted[hi][0]
  const v0 = sorted[lo][1]
  const v1 = sorted[hi][1]
  const u = Math.max(0, Math.min(1, (t - t0) / Math.max(t1 - t0, 1e-9)))

  if (logarithmic) {
    const safe0 = Math.max(v0, 1)
    const safe1 = Math.max(v1, 1)
    return Math.exp(Math.log(safe0) * (1 - u) + Math.log(safe1) * u)
  }
  return v0 + (v1 - v0) * u
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function automateParam(
  param: AudioParam,
  now: number,
  v0: number,
  v1: number,
  exponential = false
): void {
  try {
    param.cancelScheduledValues(now)
    const safe0 = exponential ? Math.max(10, Math.min(22050, v0)) : Math.max(0, Math.min(1, v0))
    const safe1 = exponential ? Math.max(10, Math.min(22050, v1)) : Math.max(0, Math.min(1, v1))
    param.setValueAtTime(safe0, now)
    if (exponential) {
      param.exponentialRampToValueAtTime(safe1, now + 0.1)
    } else {
      param.linearRampToValueAtTime(safe1, now + 0.1)
    }
  } catch {
    param.value = v0
  }
}

interface ActiveMixSession {
  plan: AutoMixPlan
  a: AutoMixDeckPlan
  b: AutoMixDeckPlan
  outgoingSong: Song
  targetSong: Song
  targetIndex: number
  phase: AutoMixPhase
  fetchedAt: number
  aRampIndex: number
  deckBElement?: HTMLAudioElement
  readyCleanup?: () => void
}

interface ActiveMixTail {
  outgoingElement: HTMLAudioElement
  outgoingSong: Song
  stopAt: number
  automationEnd: number
  ramp: [number, number][]
  rampIndex: number
  outgoingStopped: boolean
}

export interface EngineDelegate {
  getActiveElement: () => HTMLAudioElement
  getIdleElement: () => HTMLAudioElement
  getCurrentSong: () => Song | undefined
  getNextCandidate: () => { song: Song; index: number } | undefined
  isPlaybackActive: () => boolean
  onHandoff: (targetSong: Song, targetIndex: number) => void
  onMixCancelled: (reprepareGapless: boolean) => void
  onStateChanged: (state: AutoMixState, isAutoMixing: boolean) => void
}

export class MixSessionManager {
  private session: ActiveMixSession | null = null
  private tail: ActiveMixTail | null = null
  private plannedMixRecord: PlannedMix | null = null
  private note: string | undefined
  private delegate: EngineDelegate | null = null

  private tickTimer?: ReturnType<typeof setInterval>
  private startPollTimer?: ReturnType<typeof setInterval>
  private prepareLead = 16

  setDelegate(delegate: EngineDelegate): void {
    this.delegate = delegate
  }

  get plannedMix(): PlannedMix | null {
    return this.plannedMixRecord
  }

  get currentPhase(): AutoMixPhase {
    if (this.tail) return 'tail'
    return this.session?.phase ?? 'idle'
  }

  get isAutoMixing(): boolean {
    return this.session?.phase === 'mixing' || this.tail !== null
  }

  /**
   * Plans AutoMix for currentSong -> natural next song.
   * Called on song change, queue change, or setting change.
   */
  async plan(): Promise<void> {
    if (!this.delegate) return
    const current = this.delegate.getCurrentSong()
    const nextInfo = this.delegate.getNextCandidate()

    // If mid-session beyond planned, don't clobber
    if (this.session && this.session.phase !== 'planned') {
      return
    }

    this.session = null
    this.plannedMixRecord = null
    this.note = undefined

    if (!settings().autoMixEnabled) {
      this.notifyState()
      return
    }

    if (!current) {
      this.note = undefined
      this.notifyState()
      return
    }

    if (!nextInfo) {
      this.note = 'Nothing up next'
      this.notifyState()
      return
    }

    const fromId = current.id
    const toId = nextInfo.song.id

    if (fromId === toId) {
      this.note = 'No transition for this pair'
      this.notifyState()
      return
    }

    try {
      const plan = await autoMixClient.plan(fromId, toId)
      if (!plan) {
        this.note = 'Couldn\u2019t reach AutoMix on your server'
        this.notifyState()
        return
      }

      if (plan.mode === 'gapless') {
        this.note = 'Gapless: these songs run into each other'
        this.notifyState()
        return
      }

      if (!isMix(plan) || !plan.a || !plan.b) {
        this.note = 'No transition for this pair'
        this.notifyState()
        return
      }

      const activeEl = this.delegate.getActiveElement()
      const t = activeEl.currentTime
      if (t >= plan.a.start - 1.5) {
        this.note = 'Too close to the end to blend this time'
        this.notifyState()
        return
      }

      this.session = {
        plan,
        a: plan.a,
        b: plan.b,
        outgoingSong: current,
        targetSong: nextInfo.song,
        targetIndex: nextInfo.index,
        phase: 'planned',
        fetchedAt: Date.now(),
        aRampIndex: 0
      }

      this.plannedMixRecord = {
        plan,
        from: current,
        to: nextInfo.song
      }

      this.note = plan.final === true ? undefined : 'Still analysing one of these songs: a smooth crossfade for now'

      // Pre-cache next song audio immediately
      streamCache.prioritize(nextInfo.song, undefined, undefined, true)
      scheduleUpcomingPrefetch()
      this.notifyState()
      this.ensureTickTimer()

      log.info(`AutoMix planned: ${plan.mode} at ${plan.a.start.toFixed(2)}s (${plan.reason ?? ''})`, 'automix')
    } catch (e) {
      log.error(`AutoMix planning failed: ${errorMessage(e)}`, 'automix')
      this.note = 'Couldn\u2019t reach AutoMix on your server'
      this.notifyState()
    }
  }

  /**
   * Main 50 ms tick driving AutoMix automation, startup trigger, and phase-lock loop.
   */
  tick(): void {
    if (!this.delegate) return

    // 1. Process tail if active
    if (this.tail) {
      this.processTail()
    }

    if (!this.session) {
      if (!this.tail) {
        this.stopTickTimer()
      }
      return
    }

    const activeEl = this.delegate.getActiveElement()
    const t = activeEl.currentTime
    const session = this.session

    // Ramp Deck A rate before start
    if (session.phase !== 'scheduled' && session.phase !== 'mixing') {
      this.rampOutgoingRate(session, t, activeEl)
    }

    switch (session.phase) {
      case 'planned': {
        // Refresh provisional plan periodically if far enough from start
        if (session.plan.final !== true && Date.now() - session.fetchedAt > 20000 && t < session.a.start - this.prepareLead - 5) {
          session.fetchedAt = Date.now()
          void this.refreshProvisionalPlan(session)
        }

        // Trigger preparation at a.start - 16s
        if (t >= session.a.start - this.prepareLead && this.delegate.isPlaybackActive()) {
          const isLocal = isSongLocal(session.targetSong.id)
          if (isLocal) {
            if (t > session.a.start - 1.0) {
              log.info('AutoMix: too late to prepare, playing gapless', 'automix')
              this.cancel(false)
            } else {
              this.beginPreparing(session)
            }
          } else if (t > session.a.start - 3.0) {
            log.info(`AutoMix: ${session.targetSong.title} not downloaded in time, playing gapless`, 'automix')
            this.note = 'Next song was still downloading, so it played gapless'
            this.cancel(false)
          } else {
            streamCache.prioritize(session.targetSong, undefined, undefined, true)
            this.note = 'Downloading the next song for the blend\u2026'
            this.notifyState()
          }
        }
        break
      }

      case 'preparing': {
        if (t > session.a.start - 0.4) {
          log.info('AutoMix: incoming song not ready in time, playing gapless', 'automix')
          this.cancel(true)
        }
        break
      }

      case 'ready': {
        if (this.delegate.isPlaybackActive()) {
          this.scheduleStartupPoll(session)
        } else if (t > session.a.start - 0.4) {
          this.cancel(true)
        }
        break
      }

      case 'scheduled': {
        // Deck B is polled via high-resolution loop; if t >= a.start transition to mixing
        if (t >= session.a.start) {
          session.phase = 'mixing'
          this.notifyState()
        }
        break
      }

      case 'mixing': {
        this.processMixing(session, activeEl, t)
        break
      }
    }
  }

  private rampOutgoingRate(session: ActiveMixSession, t: number, el: HTMLAudioElement): void {
    const ramp = session.a.rateRamp
    if (!ramp || ramp.length === 0) return

    while (session.aRampIndex < ramp.length && ramp[session.aRampIndex].length >= 2 && t >= ramp[session.aRampIndex][0]) {
      const rate = ramp[session.aRampIndex][1]
      el.playbackRate = rate
      session.aRampIndex++
    }
  }

  private beginPreparing(session: ActiveMixSession): void {
    if (!this.delegate) return
    const localUrl = getLocalAudioURL(session.targetSong.id)
    if (!localUrl) {
      log.info('AutoMix: local URL missing at prepare, playing gapless', 'automix')
      this.cancel(true)
      return
    }

    session.phase = 'preparing'
    this.note = undefined
    this.notifyState()

    const idle = this.delegate.getIdleElement()
    session.deckBElement = idle

    // Mute Deck B mixGain initially
    const ctx = getAudioContext()
    const now = ctx?.currentTime ?? 0
    const mixGainB = getDeckMixGainNode(idle)
    mixGainB.gain.cancelScheduledValues(now)
    mixGainB.gain.setValueAtTime(0, now)

    // Set ReplayGain on deckGain node
    const gainVal = computeReplayGain(session.targetSong, settings().replayGainMode)
    setDeckGain(idle, gainVal)

    idle.src = localUrl
    idle.currentTime = Math.max(0, session.b.start)
    idle.playbackRate = session.b.rate ?? 1
    idle.preservesPitch = true

    const onCanPlay = () => {
      cleanup()
      if (this.session === session && session.phase === 'preparing') {
        session.phase = 'ready'
        this.notifyState()
        if (this.delegate?.isPlaybackActive()) {
          this.scheduleStartupPoll(session)
        }
      }
    }

    const onError = () => {
      cleanup()
      if (this.session === session) {
        log.error(`AutoMix incoming deck error: ${idle.error?.message ?? 'unknown'}`, 'automix')
        this.cancel(true)
      }
    }

    idle.addEventListener('canplaythrough', onCanPlay, { once: true })
    idle.addEventListener('error', onError, { once: true })

    const cleanup = () => {
      idle.removeEventListener('canplaythrough', onCanPlay)
      idle.removeEventListener('error', onError)
    }
    session.readyCleanup = cleanup
    idle.load()
  }

  /**
   * High-resolution polling loop to start Deck B at exact millisecond alignment.
   * Polls every 5 ms when within 500 ms of start, else 100 ms.
   */
  private scheduleStartupPoll(session: ActiveMixSession): void {
    if (this.startPollTimer) clearInterval(this.startPollTimer)
    session.phase = 'scheduled'
    this.notifyState()

    const compensation = 0.02 // output latency compensation (~20ms)

    const poll = () => {
      if (this.session !== session || !this.delegate) {
        if (this.startPollTimer) clearInterval(this.startPollTimer)
        this.startPollTimer = undefined
        return
      }

      const activeEl = this.delegate.getActiveElement()
      const t = activeEl.currentTime
      const remaining = session.a.start - compensation - t

      if (remaining <= 0) {
        // Trigger B start!
        if (this.startPollTimer) clearInterval(this.startPollTimer)
        this.startPollTimer = undefined

        const idle = session.deckBElement ?? this.delegate.getIdleElement()
        idle.playbackRate = session.b.rate ?? 1
        idle.preservesPitch = true

        void idle.play().catch((e) => {
          log.error(`AutoMix Deck B play error: ${errorMessage(e)}`, 'automix')
          this.cancel(true)
        })

        // Also ensure A is at blend rate
        activeEl.playbackRate = session.a.rate ?? 1
        activeEl.preservesPitch = true

        session.phase = 'mixing'
        this.notifyState()
        log.info(`AutoMix blend started at A media time ${t.toFixed(2)}s`, 'automix')
      } else if (remaining < 0.5) {
        // Speed up polling to 5 ms when within 500 ms
        if (this.startPollIntervalMs !== 5) {
          if (this.startPollTimer) clearInterval(this.startPollTimer)
          this.startPollIntervalMs = 5
          this.startPollTimer = setInterval(poll, 5)
        }
      }
    }

    this.startPollIntervalMs = 100
    this.startPollTimer = setInterval(poll, 100)
    poll()
  }
  private startPollIntervalMs = 100

  private processMixing(session: ActiveMixSession, activeEl: HTMLAudioElement, t: number): void {
    if (!this.delegate) return
    const idle = session.deckBElement ?? this.delegate.getIdleElement()
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    // 1. DSP Automation for Deck A on its media timeline
    const aMedia = t
    const aMediaFuture = t + 0.1 * (session.a.rate ?? 1)
    const gA0 = evaluateCurve(session.a.gain, aMedia, 1.0)
    const gA1 = evaluateCurve(session.a.gain, aMediaFuture, 1.0)
    const hpfA0 = evaluateCurve(session.a.hpf, aMedia, 20.0, true)
    const hpfA1 = evaluateCurve(session.a.hpf, aMediaFuture, 20.0, true)
    const lpfA0 = evaluateCurve(session.a.lpf, aMedia, 20000.0, true)
    const lpfA1 = evaluateCurve(session.a.lpf, aMediaFuture, 20000.0, true)

    automateParam(getDeckMixGainNode(activeEl).gain, now, gA0, gA1, false)
    automateParam(getDeckHpfNode(activeEl).frequency, now, hpfA0, hpfA1, true)
    automateParam(getDeckLpfNode(activeEl).frequency, now, lpfA0, lpfA1, true)

    // 2. DSP Automation for Deck B on its media timeline
    const bMedia = idle.currentTime
    const bMediaFuture = bMedia + 0.1 * (session.b.rate ?? 1)
    const gB0 = evaluateCurve(session.b.gain, bMedia, 1.0)
    const gB1 = evaluateCurve(session.b.gain, bMediaFuture, 1.0)
    const hpfB0 = evaluateCurve(session.b.hpf, bMedia, 20.0, true)
    const hpfB1 = evaluateCurve(session.b.hpf, bMediaFuture, 20.0, true)
    const lpfB0 = evaluateCurve(session.b.lpf, bMedia, 20000.0, true)
    const lpfB1 = evaluateCurve(session.b.lpf, bMediaFuture, 20000.0, true)

    automateParam(getDeckMixGainNode(idle).gain, now, gB0, gB1, false)
    automateParam(getDeckHpfNode(idle).frequency, now, hpfB0, hpfB1, true)
    automateParam(getDeckLpfNode(idle).frequency, now, lpfB0, lpfB1, true)

    // 3. Phase-Lock Loop
    const bRate = session.b.rate ?? 1
    const aRate = session.a.rate ?? 1
    const bExp = session.b.start + (t - session.a.start) * (bRate / aRate)
    const error = idle.currentTime - bExp

    if (Math.abs(error) > 0.12) {
      idle.currentTime = bExp
    } else {
      const nudge = clamp(error * 0.5, -0.01, 0.01)
      idle.playbackRate = bRate * (1 - nudge)
    }

    // 4. Check Handoff
    const handoffAt = session.a.handoff ?? session.a.start
    if (t >= handoffAt) {
      this.executeHandoff(session, activeEl, idle)
    }
  }

  private executeHandoff(
    session: ActiveMixSession,
    outgoingEl: HTMLAudioElement,
    _incomingEl: HTMLAudioElement
  ): void {
    if (!this.delegate) return

    const curves = [session.b.gain, session.b.hpf, session.b.lpf, session.b.rateRamp ?? []]
    const automationEnd = curves.reduce((max, curve) => {
      const last = curve && curve.length > 0 ? curve[curve.length - 1][0] : 0
      return Math.max(max, last)
    }, 0)

    this.tail = {
      outgoingElement: outgoingEl,
      outgoingSong: session.outgoingSong,
      stopAt: session.a.stop ?? session.a.start,
      automationEnd,
      ramp: session.b.rateRamp ?? [],
      rampIndex: 0,
      outgoingStopped: false
    }

    const targetSong = session.targetSong
    const targetIndex = session.targetIndex
    this.session = null

    // Delegate swaps decks, sets index to targetIndex, scrobbles, saves queue without reloading B
    this.delegate.onHandoff(targetSong, targetIndex)
    this.notifyState()

    log.info(`AutoMix handoff to ${targetSong.title}`, 'automix')
  }

  private processTail(): void {
    if (!this.tail || !this.delegate) return
    const tail = this.tail
    const activeEl = this.delegate.getActiveElement() // Deck B now active!
    const ctx = getAudioContext()
    const now = ctx?.currentTime ?? 0

    // 1. Automate outgoing Deck A until stopAt
    if (!tail.outgoingStopped) {
      const tOut = tail.outgoingElement.currentTime
      if (tOut >= tail.stopAt) {
        tail.outgoingStopped = true
        tail.outgoingElement.pause()
        tail.outgoingElement.removeAttribute('src')
        tail.outgoingElement.load()
        resetDeckAutoMix(tail.outgoingElement)
      } else {
        const tOutFuture = tOut + 0.1
        const gA0 = evaluateCurve(this.plannedMixRecord?.plan.a?.gain, tOut, 0.0)
        const gA1 = evaluateCurve(this.plannedMixRecord?.plan.a?.gain, tOutFuture, 0.0)
        const hpfA0 = evaluateCurve(this.plannedMixRecord?.plan.a?.hpf, tOut, 20.0, true)
        const hpfA1 = evaluateCurve(this.plannedMixRecord?.plan.a?.hpf, tOutFuture, 20.0, true)
        const lpfA0 = evaluateCurve(this.plannedMixRecord?.plan.a?.lpf, tOut, 20000.0, true)
        const lpfA1 = evaluateCurve(this.plannedMixRecord?.plan.a?.lpf, tOutFuture, 20000.0, true)

        automateParam(getDeckMixGainNode(tail.outgoingElement).gain, now, gA0, gA1, false)
        automateParam(getDeckHpfNode(tail.outgoingElement).frequency, now, hpfA0, hpfA1, true)
        automateParam(getDeckLpfNode(tail.outgoingElement).frequency, now, lpfA0, lpfA1, true)
      }
    }

    // 2. Automate incoming Deck B filters & gain during tail
    const bMedia = activeEl.currentTime
    const bMediaFuture = bMedia + 0.1
    const gB0 = evaluateCurve(this.plannedMixRecord?.plan.b?.gain, bMedia, 1.0)
    const gB1 = evaluateCurve(this.plannedMixRecord?.plan.b?.gain, bMediaFuture, 1.0)
    const hpfB0 = evaluateCurve(this.plannedMixRecord?.plan.b?.hpf, bMedia, 20.0, true)
    const hpfB1 = evaluateCurve(this.plannedMixRecord?.plan.b?.hpf, bMediaFuture, 20.0, true)
    const lpfB0 = evaluateCurve(this.plannedMixRecord?.plan.b?.lpf, bMedia, 20000.0, true)
    const lpfB1 = evaluateCurve(this.plannedMixRecord?.plan.b?.lpf, bMediaFuture, 20000.0, true)

    automateParam(getDeckMixGainNode(activeEl).gain, now, gB0, gB1, false)
    automateParam(getDeckHpfNode(activeEl).frequency, now, hpfB0, hpfB1, true)
    automateParam(getDeckLpfNode(activeEl).frequency, now, lpfB0, lpfB1, true)

    // 3. Apply Deck B rate ramp easing back to 1.0
    while (tail.rampIndex < tail.ramp.length && tail.ramp[tail.rampIndex].length >= 2 && bMedia >= tail.ramp[tail.rampIndex][0]) {
      const rate = tail.ramp[tail.rampIndex][1]
      activeEl.playbackRate = rate
      tail.rampIndex++
    }

    // 4. Check if tail finished
    if (tail.outgoingStopped && tail.rampIndex >= tail.ramp.length && bMedia >= tail.automationEnd) {
      this.endTail(tail)
    }
  }

  private endTail(tail: ActiveMixTail): void {
    if (!this.delegate) return
    const activeEl = this.delegate.getActiveElement()
    activeEl.playbackRate = 1
    resetDeckAutoMix(activeEl)
    if (!tail.outgoingStopped) {
      tail.outgoingElement.pause()
      tail.outgoingElement.removeAttribute('src')
      tail.outgoingElement.load()
      resetDeckAutoMix(tail.outgoingElement)
    }

    this.tail = null
    this.notifyState()
    log.info('AutoMix tail completed, transition finished', 'automix')

    // Plan next transition from newly active song
    void this.plan()
  }

  // MARK: Interruptions

  /**
   * Drops a planned/prepared transition.
   * `reprepareGapless` restores the standard gapless successor on the idle deck.
   */
  cancel(reprepareGapless: boolean): void {
    if (this.startPollTimer) {
      clearInterval(this.startPollTimer)
      this.startPollTimer = undefined
    }

    if (this.session) {
      const session = this.session
      session.readyCleanup?.()

      if (session.deckBElement) {
        session.deckBElement.pause()
        session.deckBElement.removeAttribute('src')
        session.deckBElement.load()
        resetDeckAutoMix(session.deckBElement)
      }

      if (this.delegate) {
        const activeEl = this.delegate.getActiveElement()
        activeEl.playbackRate = 1
        resetDeckAutoMix(activeEl)
      }

      this.session = null
    }

    this.notifyState()
    if (this.delegate) {
      this.delegate.onMixCancelled(reprepareGapless)
    }
  }

  /**
   * Settle AutoMix at once: keeps incoming if requested, or cancels.
   */
  settle(keepIncoming: boolean): void {
    if (this.session) {
      if (keepIncoming && (this.session.phase === 'mixing' || this.session.phase === 'scheduled')) {
        const idle = this.session.deckBElement ?? this.delegate?.getIdleElement()
        if (idle && this.delegate) {
          this.executeHandoff(this.session, this.delegate.getActiveElement(), idle)
        }
      } else {
        this.cancel(false)
      }
    }

    if (this.tail) {
      this.tail.ramp = []
      this.endTail(this.tail)
    }
  }

  onSeek(_to: number): void {
    if (this.tail) {
      this.settle(true)
      return
    }
    if (this.session) {
      if (this.session.phase !== 'planned' || this.session.aRampIndex > 0) {
        this.cancel(false)
        void this.plan()
      }
    }
  }

  onNext(): void {
    if (this.session?.phase === 'mixing') {
      this.settle(true)
    } else if (this.session) {
      this.cancel(false)
    }
    if (this.tail) {
      this.settle(true)
    }
  }

  onPrevious(): void {
    this.cancel(false)
    if (this.tail) {
      this.settle(false)
    }
  }

  onPause(): void {
    if (this.session) {
      if (this.session.phase === 'scheduled') {
        if (this.startPollTimer) {
          clearInterval(this.startPollTimer)
          this.startPollTimer = undefined
        }
        this.session.deckBElement?.pause()
        this.session.phase = 'ready'
        this.notifyState()
      } else if (this.session.phase === 'mixing') {
        this.session.deckBElement?.pause()
      }
    }
    if (this.tail) {
      this.tail.outgoingElement.pause()
    }
  }

  onResume(): boolean {
    if (this.session?.phase === 'ready') {
      this.scheduleStartupPoll(this.session)
      return true
    }
    if (this.session?.phase === 'mixing' && this.session.deckBElement) {
      void this.session.deckBElement.play()
      return true
    }
    if (this.tail && !this.tail.outgoingStopped) {
      void this.tail.outgoingElement.play()
      return true
    }
    return false
  }

  onQueueChanged(): void {
    if (this.session && (this.session.phase === 'planned' || this.session.phase === 'preparing' || this.session.phase === 'ready')) {
      const nextInfo = this.delegate?.getNextCandidate()
      if (!nextInfo || nextInfo.song.id !== this.session.targetSong.id) {
        this.cancel(true)
        void this.plan()
      }
    }
  }

  previewAutoMix(): void {
    if (!this.session || this.session.phase !== 'planned' || !this.delegate) return
    const activeEl = this.delegate.getActiveElement()
    const targetTime = Math.max(0, this.session.a.start - 12)
    activeEl.currentTime = targetTime
    if (activeEl.paused) {
      void activeEl.play()
    }
  }

  get canPreview(): boolean {
    return this.session !== null && this.session.phase === 'planned'
  }

  private async refreshProvisionalPlan(session: ActiveMixSession): Promise<void> {
    try {
      const plan = await autoMixClient.plan(session.outgoingSong.id, session.targetSong.id)
      if (plan && plan.final === true && this.session === session && session.phase === 'planned') {
        this.session = null
        await this.plan()
      }
    } catch {
      // Ignore background refresh failure
    }
  }

  private ensureTickTimer(): void {
    if (this.tickTimer) return
    this.tickTimer = setInterval(() => this.tick(), 50)
  }

  private stopTickTimer(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer)
      this.tickTimer = undefined
    }
  }

  private notifyState(): void {
    if (!this.delegate) return
    const phase = this.currentPhase
    const nextSongId = this.session?.targetSong.id ?? this.plannedMixRecord?.to.id
    const plan = this.session?.plan ?? this.plannedMixRecord?.plan

    this.delegate.onStateChanged(
      {
        phase,
        plan,
        nextSongId,
        note: this.note
      },
      this.isAutoMixing
    )
  }
}

export const mixSession = new MixSessionManager()
