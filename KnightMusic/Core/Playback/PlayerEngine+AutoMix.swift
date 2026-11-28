import AVFoundation
import CoreMedia
import Foundation

/// A transition being prepared or played: the incoming song on its own deck, started at an exact host time so
/// its beats land on the outgoing song's, then handed the "current song" role.
@MainActor
final class MixSession {
    enum Phase { case planned, preparing, ready, scheduled, mixing }

    let plan: AutoMixPlan
    let a: AutoMixPlan.Deck
    let b: AutoMixPlan.Deck
    /// Replaced by its twin when A changes tempo (see Retempo).
    var outgoing: PreparedItem
    let target: QueueEntry
    /// Chosen when preparation starts (the previous transition's deck may still be fading out at plan time).
    var deck: AVQueuePlayer?
    var phase: Phase = .planned
    var incoming: PreparedItem?
    var statusObservation: NSKeyValueObservation?
    var fetchedAt = ProcessInfo.processInfo.systemUptime

    /// B's rate. When A can't change tempo seamlessly (a stream has no tap) A stays at 1 and B takes the whole ratio.
    var rate: Float { aHeld ? Float((b.rate ?? 1) / (a.rate ?? 1)) : Float(b.rate ?? 1) }
    /// A's rate while B plays (1 unless the tempos meet halfway).
    var aRate: Float { aHeld ? 1 : Float(a.rate ?? 1) }
    var aTempo: TempoStep = .pending
    /// A always keeps its own tempo: B takes the whole ratio, baked into its item (see TimeWarp), so neither deck
    /// ever changes rate while it sounds.
    var aHeld = true
    /// B's item carries its tempo as scaled edits and its deck runs at 1.
    var warped = false
    /// The rate B's deck actually runs at.
    var deckRate: Float { warped ? 1 : rate }

    init(plan: AutoMixPlan, a: AutoMixPlan.Deck, b: AutoMixPlan.Deck, outgoing: PreparedItem, target: QueueEntry) {
        self.plan = plan
        self.a = a
        self.b = b
        self.outgoing = outgoing
        self.target = target
    }
}

/// After the handoff: the previous song fading out on its old deck, and the new song easing back to its tempo.
@MainActor
final class MixTail {
    let player: AVQueuePlayer
    let prepared: PreparedItem
    let stopAt: Double
    let outgoingRate: Float
    /// The incoming song's media time after which its automation is flat (gain 1, filters open).
    let automationEnd: Double
    /// B's media time at which it goes back to its own tempo (the plan's ramp start).
    let tempoAt: Double
    var tempo: TempoStep
    var finished = false

    init(player: AVQueuePlayer, prepared: PreparedItem, stopAt: Double, outgoingRate: Float, automationEnd: Double,
         tempoAt: Double, tempo: TempoStep) {
        self.player = player
        self.prepared = prepared
        self.stopAt = stopAt
        self.outgoingRate = outgoingRate
        self.automationEnd = automationEnd
        self.tempoAt = tempoAt
        self.tempo = tempo
    }
}

/// A deck's one tempo change: pending, its twin preparing, failed (falls back to a hard rate change) or done.
enum TempoStep { case pending, running, failed, done }

extension PlayerEngine {
    /// How long before the transition the incoming deck starts loading and pre-rolling.
    private var prepareLead: Double { 16 }

    var isAutoMixing: Bool { autoMixActive }

    // MARK: Planning

    /// Fetch a plan for current → natural next. Called from `prepareNext`, so it follows every queue change.
    func planAutoMix() {
        if let session = mixSession, session.phase != .planned { return }
        mixSession = nil
        autoMixPlanTask?.cancel()
        plannedMix = nil
        autoMixNote = nil
        guard settings.autoMix || settings.crossfadeSeconds > 0, let tracked, !tracked.isRadio, currentRadio == nil else { return }
        guard !settings.speedChanged else {
            autoMixNote = "Transitions are off while the playback speed is changed"
            return
        }
        guard repeatMode != .one, !endOfSongArmed else {
            autoMixNote = repeatMode == .one ? "Repeat One is on" : "Sleep timer ends after this song"
            return
        }
        guard !player.isExternalPlaybackActive else {
            autoMixNote = "AutoMix pauses while playing to AirPlay"
            return
        }
        guard let index = naturalNextIndex(), order.indices.contains(index), order[index].id != tracked.entry.id else {
            autoMixNote = "Nothing up next"
            return
        }
        let target = order[index]
        // YouTube songs never mix: a blend needs the whole next song downloaded first, which YouTube shouldn't do.
        if tracked.entry.song.isYouTube || target.song.isYouTube {
            if settings.autoMix { autoMixNote = "AutoMix is for library songs" }
            return
        }
        if let note = contextSkipNote(from: tracked.entry.song, to: target.song) {
            autoMixNote = note
            return
        }
        guard settings.autoMix else {
            installPlan(crossfadePlan(from: tracked, seconds: Double(settings.crossfadeSeconds)), trackedEntry: tracked.entry.id, target: target)
            return
        }
        guard let provider = services.autoMix else {
            autoMixNote = "Connect to your server to use AutoMix"
            return
        }
        let fromId = tracked.entry.song.id, toId = target.song.id
        let trackedEntry = tracked.entry.id
        autoMixPlanTask = Task { [weak self] in
            let plan = await provider.plan(from: fromId, to: toId)
            guard !Task.isCancelled, let self else { return }
            self.installPlan(plan, trackedEntry: trackedEntry, target: target)
        }
        prefetchUpcomingPlans(provider)
    }

    /// Album tracks played back to back in order keep the album's own transitions (live sets, segues, gapless masters).
    private func contextSkipNote(from current: Song, to next: Song) -> String? {
        guard settings.autoMix, settings.autoMixKeepsAlbums, !shuffleEnabled,
              let album = current.albumId, !album.isEmpty, album == next.albumId,
              let track = current.track, next.track == track + 1,
              (current.discNumber ?? 1) == (next.discNumber ?? 1) else { return nil }
        return "Playing the album as recorded"
    }

    /// Plain equal-power crossfade over the last `seconds` of the current song (AutoMix off, crossfade on).
    private func crossfadePlan(from outgoing: PreparedItem, seconds: Double) -> AutoMixPlan {
        let itemDuration = outgoing.item.duration
        let duration = itemDuration.isNumeric && itemDuration.seconds > 0 ? itemDuration.seconds : outgoing.entry.song.durationSeconds
        guard duration > seconds * 2 + 10 else {
            return AutoMixPlan(version: AutoMixPlan.supportedVersion, mode: .gapless, reason: "song too short to crossfade", final: true)
        }
        let start = duration - seconds, stop = duration - 0.05
        let a = AutoMixPlan.Deck(start: start, handoff: start + seconds / 2, stop: stop, rate: nil,
                                 gain: [[start, 1], [start + seconds / 2, 0.71], [stop, 0]], hpf: [], lpf: [], rateRamp: nil)
        let b = AutoMixPlan.Deck(start: 0, handoff: nil, stop: nil, rate: nil,
                                 gain: [[0, 0], [seconds / 2, 0.71], [seconds, 1]], hpf: [], lpf: [], rateRamp: nil)
        return AutoMixPlan(version: AutoMixPlan.supportedVersion, mode: .crossfade, reason: "crossfade", final: true, a: a, b: b)
    }

    /// The next ~20 transitions of the queue, fetched once in the background (they then mix offline too).
    private func prefetchUpcomingPlans(_ provider: AutoMixPlanProvider) {
        let upcoming = Array(order.dropFirst(currentIndex).prefix(21)).map(\.song).filter { !$0.isYouTube }.map(\.id)
        guard upcoming.count > 2 else { return }
        let pairs = zip(upcoming, upcoming.dropFirst()).filter { $0 != $1 }.map { (from: $0, to: $1) }
        let signature = pairs.map { "\($0.from)>\($0.to)" }.joined(separator: ",")
        guard signature != lastPrefetchSignature else { return }
        lastPrefetchSignature = signature
        Task.detached(priority: .utility) { await provider.prefetch(pairs: pairs) }
    }

    private func installPlan(_ plan: AutoMixPlan?, trackedEntry: UUID, target: QueueEntry) {
        guard let tracked, tracked.entry.id == trackedEntry,
              let index = naturalNextIndex(), order.indices.contains(index), order[index].id == target.id else { return }
        if let session = mixSession, session.phase != .planned { return }
        guard let plan else {
            autoMixNote = "Couldn\u{2019}t reach AutoMix on your server"
            return
        }
        guard plan.isMix, let a = plan.a, let b = plan.b else {
            autoMixNote = plan.mode == .gapless ? "Gapless: these songs run into each other" : "No transition for this pair"
            return
        }
        // Not enough of A left to pre-roll B: keep the gapless handover for this pair.
        guard elapsedNow() < a.start - 1.5 else {
            autoMixNote = "Too close to the end to blend this time"
            return
        }
        mixSession = MixSession(plan: plan, a: a, b: b, outgoing: tracked, target: target)
        plannedMix = PlannedMix(plan: plan, from: tracked.entry.song, to: target.song)
        ensureLocal(target.song)
        autoMixNote = plan.final == true ? nil : "Still analysing one of these songs: a smooth crossfade for now"
        Log.playback.info("AutoMix planned: \(plan.mode.rawValue) at \(String(format: "%.2f", a.start))s (\(plan.reason ?? ""))")
    }

    private func takeSpareDeck() -> AVQueuePlayer {
        if let tail = mixTail, tail.player === spareDeck { return AVQueuePlayer() }
        return spareDeck
    }

    // MARK: Tick (4 Hz, from the main player's time observer)

    func autoMixTick() {
        defer { updateMixClock() }
        tickTail()
        guard let session = mixSession else { return }
        let t = elapsedNow()
        if session.phase != .scheduled, session.phase != .mixing { retempoOutgoing(session, at: t) }
        switch session.phase {
        case .planned:
            if session.plan.final != true, ProcessInfo.processInfo.systemUptime - session.fetchedAt > 20,
               t < session.a.start - prepareLead - 5 {
                session.fetchedAt = ProcessInfo.processInfo.systemUptime
                refreshProvisionalPlan(session)
            }
            if t >= session.a.start - prepareLead, isPlaying {
                if isLocal(session.target.song) {
                    if t > session.a.start - 1.0 { cancelMix(reprepare: false) } else { beginPreparing(session) }
                } else if t > session.a.start - 3.0 {
                    // A deck started on the host clock can't wait for network data: it would play silence.
                    Log.playback.warning("AutoMix: \(session.target.song.title) not downloaded in time, playing gapless")
                    cancelMix(reprepare: false)
                    autoMixNote = "Next song was still downloading, so it played gapless"
                } else {
                    ensureLocal(session.target.song)
                    autoMixNote = "Downloading the next song for the blend\u{2026}"
                }
            }
        case .preparing:
            if t > session.a.start - 0.4 {
                Log.playback.warning("AutoMix: incoming song not ready in time, playing gapless")
                cancelMix(reprepare: true)
            }
        case .ready:
            if isPlaying, player.rate > 0 { schedule(session) }
            else if t > session.a.start - 0.4 { cancelMix(reprepare: true) }
        case .scheduled:
            if t >= session.a.start || incomingElapsed(session) > 0.05 {
                session.phase = .mixing
                autoMixActive = true
            }
        case .mixing:
            let handoff = session.a.handoff ?? session.a.start
            // A stalled stream or an early end must not keep the previous song "current" while B plays.
            let dueOnB = incomingElapsed(session) >= (handoff - session.a.start) / Double(session.aRate) + 0.5
            let outgoingGone = player.currentItem !== session.outgoing.item
            if t >= handoff || dueOnB || outgoingGone { handOff(session) }
        }
    }

    /// Wall-clock seconds the incoming deck has been playing (0 before it starts).
    private func incomingElapsed(_ session: MixSession) -> Double {
        guard let deck = session.deck, deck.rate > 0, let incoming = session.incoming else { return 0 }
        let t = deck.currentTime().seconds
        guard t.isFinite else { return 0 }
        return max(0, (t - incoming.itemTime(session.b.start)) / Double(session.deckRate))
    }

    /// A 4 Hz tick of its own while two decks are involved: the main time observer goes quiet when A stalls.
    private func updateMixClock() {
        let needed = mixTail != nil || mixSession.map { $0.phase == .scheduled || $0.phase == .mixing } == true
        if needed, mixClock == nil {
            let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.autoMixTick() }
            }
            RunLoop.main.add(timer, forMode: .common)
            mixClock = timer
        } else if !needed, let mixClock {
            mixClock.invalidate()
            self.mixClock = nil
        }
    }

    /// A moves to the blend tempo before B comes in (only when the tempos meet halfway), on a bar line shortly before
    /// B: its twin takes over at the new rate (an AVPlayer rate change would cut the audio). When that can't be done
    /// seamlessly A keeps its tempo and B takes the whole ratio.
    private func retempoOutgoing(_ session: MixSession, at t: Double) {
        guard session.aTempo == .pending, !session.aHeld, tracked === session.outgoing, isPlaying else { return }
        guard abs(session.aRate - 1) > 0.0005 else {
            session.aTempo = .done
            return
        }
        guard let last = session.a.rateRamp?.last, last.count >= 2 else {
            session.aHeld = true
            return
        }
        let at = last[0]
        guard t >= at - 3 else { return }
        if t < at - 0.8, isLocal(session.target.song), startRetempo(.outgoing, at: at, to: session.aRate) {
            session.aTempo = .running
        } else {
            session.aHeld = true
            Log.playback.info("AutoMix: outgoing keeps its tempo, incoming takes the whole ratio")
        }
    }

    /// Outcome of a retempo started by the transition (called from Retempo).
    func retempoEnded(_ job: RetempoJob, outcome: TempoStep) {
        switch job.purpose {
        case .outgoing:
            guard let session = mixSession else { return }
            switch outcome {
            case .done: session.aTempo = .done
            case .failed: session.aHeld = true
            default: session.aTempo = .pending      // interrupted before it started: tried again if there's time
            }
        case .incoming:
            guard let tail = mixTail else { return }
            tail.tempo = outcome
        }
    }

    private func refreshProvisionalPlan(_ session: MixSession) {
        guard let provider = services.autoMix else { return }
        let fromId = session.outgoing.entry.song.id, toId = session.target.song.id
        let trackedEntry = session.outgoing.entry.id, target = session.target
        autoMixPlanTask = Task { [weak self] in
            let plan = await provider.plan(from: fromId, to: toId)
            guard !Task.isCancelled, let self, let plan, plan.final == true,
                  let current = self.mixSession, current === session, current.phase == .planned else { return }
            self.mixSession = nil
            self.installPlan(plan, trackedEntry: trackedEntry, target: target)
        }
    }

    // MARK: Preparing the incoming deck

    private func beginPreparing(_ session: MixSession) {
        guard let resolved = resolve(session.target.song), resolved.kind == .downloaded || resolved.kind == .cached else {
            cancelMix(reprepare: true)
            return
        }
        autoMixNote = nil
        session.phase = .preparing
        // A must not advance to its queued gapless successor any more: the incoming deck takes over.
        for item in player.items() where item !== session.outgoing.item { player.remove(item) }
        nextPrepared?.observations.removeAll()
        nextPrepared = nil

        attachTap(session.outgoing)
        // The tap runs on item time: an A that was itself a warped B needs its song-time curves moved onto it.
        var aDeck = session.a
        if let warp = session.outgoing.warp {
            aDeck.gain = warp.itemFrames(aDeck.gain)
            aDeck.hpf = warp.itemFrames(aDeck.hpf)
            aDeck.lpf = warp.itemFrames(aDeck.lpf)
        }
        session.outgoing.automation.set(deck: aDeck)
        if session.outgoing.resolved.kind == .streaming || session.outgoing.resolved.kind == .radio {
            startVolumeAutomation(for: session.outgoing, gain: session.a.gain)
        }

        Task { [weak self] in
            let warped = await self?.makeWarpedAsset(session, resolved: resolved)
            guard let self, self.mixSession === session, session.phase == .preparing else { return }
            self.loadIncoming(session, resolved: resolved, warped: warped)
        }
    }

    /// B's file as a composition with the blend tempo baked in, or nil when it plays at its own tempo
    /// (or the composition can't be built: B's deck then takes the rate itself).
    private func makeWarpedAsset(_ session: MixSession, resolved: ResolvedSource) async -> (AVComposition, TimeWarp)? {
        let rate = Double(session.rate)
        guard abs(rate - 1) > 0.0005 else { return nil }
        let asset = AVURLAsset(url: resolved.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let duration = try? await asset.load(.duration).seconds, duration.isFinite else { return nil }
        // The plan's ramp eases B from its own blend rate; with A held, it eases from the whole ratio instead.
        let planRate = session.b.rate ?? 1
        let ramp = (session.b.rateRamp ?? []).map { step -> [Double] in
            guard step.count >= 2, abs(planRate - 1) > 0.0005 else { return step }
            return [step[0], 1 + (rate - 1) * (step[1] - 1) / (planRate - 1)]
        }
        guard let warp = TimeWarp(start: session.b.start, rate: rate, ramp: ramp, songDuration: duration) else { return nil }
        do {
            return (try await warp.composition(of: asset), warp)
        } catch {
            Log.playback.warning("AutoMix: couldn\u{2019}t bake the tempo (\(error.localizedDescription)), using the deck rate")
            return nil
        }
    }

    private func loadIncoming(_ session: MixSession, resolved: ResolvedSource, warped: (AVComposition, TimeWarp)?) {
        let incoming: PreparedItem
        if case let (composition, warp)? = warped {
            incoming = makePrepared(entry: session.target, resolved: resolved, asset: composition)
            incoming.warp = warp
            let b = session.b
            incoming.automation.set(deck: AutoMixPlan.Deck(start: warp.itemTime(b.start), handoff: nil, stop: nil, rate: nil,
                                                           gain: warp.itemFrames(b.gain), hpf: warp.itemFrames(b.hpf),
                                                           lpf: warp.itemFrames(b.lpf), rateRamp: nil))
            session.warped = true
        } else {
            incoming = makePrepared(entry: session.target, resolved: resolved)
            incoming.automation.set(deck: session.b)
        }
        incoming.item.audioTimePitchAlgorithm = .spectral
        session.incoming = incoming
        let deck = takeSpareDeck()
        session.deck = deck
        deck.pause()
        deck.removeAllItems()
        deck.actionAtItemEnd = .advance
        deck.automaticallyWaitsToMinimizeStalling = false
        deck.defaultRate = session.deckRate
        deck.volume = deckVolume(for: session.target.song)
        deck.insert(incoming.item, after: nil)
        session.statusObservation = incoming.item.observe(\.status, options: [.initial, .new]) { [weak self, weak session] item, _ in
            let status = item.status
            Task { @MainActor in
                guard let self, let session, self.mixSession === session else { return }
                if status == .readyToPlay, session.phase == .preparing {
                    self.preroll(session)
                } else if status == .failed {
                    Log.playback.error("AutoMix: incoming item failed: \(item.error?.localizedDescription ?? "unknown")")
                    self.cancelMix(reprepare: true)
                }
            }
        }
    }

    /// Taps only go on local files: on network streams iOS audio taps are unreliable and can mute playback.
    func attachTap(_ prepared: PreparedItem) {
        guard !prepared.tapRequested, prepared.resolved.kind == .downloaded || prepared.resolved.kind == .cached else { return }
        prepared.tapRequested = true
        Task { [weak prepared] in
            guard let prepared else { return }
            prepared.tapAttached = await MixTap.attach(to: prepared.item, automation: prepared.automation)
        }
    }

    private func preroll(_ session: MixSession) {
        guard let deck = session.deck, let incoming = session.incoming else { return }
        let start = CMTime(seconds: incoming.itemTime(session.b.start), preferredTimescale: 600_000)
        deck.seek(to: start, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self, weak session] done in
            Task { @MainActor in
                guard let self, let session, self.mixSession === session, session.phase == .preparing else { return }
                guard done, deck.status == .readyToPlay else {
                    self.cancelMix(reprepare: true)
                    return
                }
                deck.preroll(atRate: session.deckRate) { [weak self, weak session] _ in
                    Task { @MainActor in
                        guard let self, let session, self.mixSession === session, session.phase == .preparing else { return }
                        session.phase = .ready
                        if self.isPlaying, self.player.rate > 0 { self.schedule(session) }
                    }
                }
            }
        }
    }

    /// Starts B at the host time A reaches `a.start`: both decks then run off the same clock, beat for beat.
    private func schedule(_ session: MixSession) {
        guard session.phase == .ready, let deck = session.deck, let incoming = session.incoming,
              let timebase = session.outgoing.item.timebase else {
            if session.phase == .ready {
                PlaybackLog.logger.error("AutoMix: outgoing item has no timebase, cancelling the blend")
                cancelMix(reprepare: true)
            }
            return
        }
        // The host-time conversion below assumes A already runs at its blend tempo.
        if abs(player.rate - session.aRate) >= 0.0005 {
            if retempoJob?.purpose == .outgoing { return }
            guard !session.aHeld, abs(player.rate - 1) < 0.0005 else {
                cancelMix(reprepare: true)
                return
            }
            session.aHeld = true
        }
        deck.defaultRate = session.deckRate
        let hostClock = CMClockGetHostTimeClock()
        let startOnA = CMTime(seconds: session.outgoing.itemTime(session.a.start), preferredTimescale: 600_000)
        let hostStart = CMSyncConvertTime(startOnA, from: timebase, to: hostClock)
        let now = CMClockGetTime(hostClock)
        guard hostStart.isValid, (hostStart - now).seconds > 0.05 else {
            cancelMix(reprepare: true)
            return
        }
        deck.automaticallyWaitsToMinimizeStalling = false
        deck.setRate(session.deckRate, time: CMTime(seconds: incoming.itemTime(session.b.start), preferredTimescale: 600_000),
                     atHostTime: hostStart)
        deck.automaticallyWaitsToMinimizeStalling = true
        session.phase = .scheduled
        Log.playback.info("AutoMix scheduled in \(String(format: "%.2f", (hostStart - now).seconds))s at rate \(String(format: "%.4f", session.rate))")
    }

    // MARK: Handoff and tail

    /// B becomes the current song (UI, lock screen, scrobbling); A keeps fading out on its old deck.
    private func handOff(_ session: MixSession) {
        guard let incoming = session.incoming, let deck = session.deck else {
            cancelMix(reprepare: true)
            return
        }
        let outgoingPlayer = player
        uninstallPlayerObservers()
        player = deck
        spareDeck = outgoingPlayer          // busy until the tail ends; `takeSpareDeck` knows
        installPlayerObservers()
        player.automaticallyWaitsToMinimizeStalling = true
        player.defaultRate = session.deckRate
        session.statusObservation = nil
        mixSession = nil

        scrobbler.end()
        tracked?.observations.removeAll()
        tracked = incoming
        nextPrepared = nil
        seekGeneration += 1
        seekTarget = nil
        publishCurrent(incoming, startAt: elapsedNow(), playing: true)
        let curves = [session.b.gain, session.b.hpf, session.b.lpf, session.b.rateRamp ?? []]
        let automationEnd = curves.compactMap { $0.last?.first }.max() ?? 0
        let tempoAt = session.b.rateRamp?.first?.first ?? automationEnd
        if let old = mixTail { stopOutgoing(old) }
        mixTail = MixTail(player: outgoingPlayer, prepared: session.outgoing, stopAt: session.a.stop ?? session.a.start,
                          outgoingRate: session.aRate, automationEnd: automationEnd, tempoAt: tempoAt,
                          tempo: abs(session.deckRate - 1) > 0.0005 ? .pending : .done)
        applyVolume()
        prepareNext()
        syncCache()
        saveQueueSoon()
        Log.playback.info("AutoMix handoff to \(incoming.entry.song.title)")
    }

    private func tickTail() {
        guard let tail = mixTail else { return }
        if !tail.finished {
            let t = tail.player.currentTime().seconds
            if tail.player.currentItem == nil || (t.isFinite && tail.prepared.songTime(t) >= tail.stopAt) { stopOutgoing(tail) }
        }
        let bTime = elapsedNow()
        // B returns to its own tempo on the ramp's first beat (A is silent by then), through its twin.
        switch tail.tempo {
        case .pending where isPlaying && bTime >= tail.tempoAt - 3:
            if startRetempo(.incoming, at: max(tail.tempoAt, bTime + 1), to: 1) {
                tail.tempo = .running
            } else if bTime >= tail.tempoAt {
                tail.tempo = .failed
            }
        case .failed:
            setRateAbruptly(1)
            tail.tempo = .done
        default:
            break
        }
        if tail.finished, tail.tempo == .done, bTime >= tail.automationEnd { endTail(tail) }
    }

    private func stopOutgoing(_ tail: MixTail) {
        stopVolumeAutomation()
        tail.finished = true
        tail.player.pause()
        tail.player.removeAllItems()
        tail.prepared.observations.removeAll()
        tail.prepared.automation.clear()
    }

    private func endTail(_ tail: MixTail) {
        if !tail.finished { stopOutgoing(tail) }
        player.defaultRate = 1
        if player.rate > 0, abs(player.rate - 1) > 0.0001 {
            player.rate = 1
            nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: 1.0)
        }
        player.automaticallyWaitsToMinimizeStalling = true
        tracked?.automation.clear()
        tail.player.automaticallyWaitsToMinimizeStalling = true
        tail.player.defaultRate = 1
        tail.player.volume = 1
        spareDeck = tail.player
        mixTail = nil
        autoMixActive = false
        applySpeed()
    }

    // MARK: Interruptions (user actions mid-transition)

    /// Drops a planned/prepared transition. `reprepare` restores the gapless successor on the main deck.
    func cancelMix(reprepare: Bool) {
        autoMixPlanTask?.cancel()
        guard let session = mixSession else { return }
        settleRetempo()
        stopVolumeAutomation()
        mixSession = nil
        plannedMix = nil
        if mixTail == nil { autoMixActive = false }
        session.statusObservation = nil
        if let deck = session.deck {
            deck.pause()
            deck.removeAllItems()
            deck.automaticallyWaitsToMinimizeStalling = true
            deck.defaultRate = 1
        }
        session.incoming?.observations.removeAll()
        session.outgoing.automation.clear()
        if tracked === session.outgoing, player.defaultRate != 1 {
            // A may have started easing into the blend tempo: back to its own.
            player.defaultRate = 1
            if player.rate > 0 {
                player.rate = 1
                nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: 1.0)
            }
        }
        applyVolume()                       // undo any volume automation on a streamed outgoing song
        if reprepare, tracked === session.outgoing { prepareNextWithoutAutoMix() }
    }

    /// Ends any transition at once: the incoming song plays alone at its own tempo, or the mix is dropped.
    func settleAutoMix(keepIncoming: Bool) {
        settleRetempo()
        if let session = mixSession {
            if keepIncoming, session.phase == .mixing || session.phase == .scheduled, session.incoming != nil {
                if session.phase == .scheduled { session.deck?.rate = session.deckRate }
                handOff(session)
            } else {
                cancelMix(reprepare: false)
            }
        }
        if let tail = mixTail {
            tail.tempo = .done
            endTail(tail)
        }
    }

    /// Pauses every deck that is sounding.
    func pauseAutoMixDecks() {
        if let session = mixSession {
            switch session.phase {
            case .scheduled:
                session.deck?.pause()           // cancels the pending start; rescheduled on resume
                session.phase = .ready
            case .mixing:
                session.deck?.pause()
            default: break
            }
        }
        mixTail?.player.pause()
    }

    /// Resumes the main deck together with any deck mid-transition, on one shared host time so they stay locked.
    /// Returns false when nothing special is going on (the caller just plays).
    func resumeAutoMixDecks() -> Bool {
        let other: AVQueuePlayer
        let otherRate: Float
        if let session = mixSession, session.phase == .mixing, let deck = session.deck {
            other = deck
            otherRate = session.deckRate
        } else if let tail = mixTail, !tail.finished {
            other = tail.player
            otherRate = tail.outgoingRate
        } else {
            return false
        }
        let clock = CMClockGetHostTimeClock()
        let start = CMClockGetTime(clock) + CMTime(seconds: 0.12, preferredTimescale: 600_000)
        let mainRate = player.defaultRate > 0 ? player.defaultRate : 1
        player.automaticallyWaitsToMinimizeStalling = false
        other.automaticallyWaitsToMinimizeStalling = false
        player.setRate(mainRate, time: player.currentTime(), atHostTime: start)
        player.automaticallyWaitsToMinimizeStalling = true
        other.setRate(otherRate, time: other.currentTime(), atHostTime: start)
        other.automaticallyWaitsToMinimizeStalling = true
        return true
    }

    // MARK: Volume automation for an outgoing stream (no tap)

    /// Fades a streamed outgoing song by its planned gain curve through the deck volume, 30 times a second.
    private func startVolumeAutomation(for prepared: PreparedItem, gain frames: [[Double]]) {
        stopVolumeAutomation()
        guard let curve = MixAutomation.Curve(frames) else { return }
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self, weak prepared] _ in
            MainActor.assumeIsolated {
                guard let self, let prepared else { return }
                let deck: AVQueuePlayer? = self.tracked === prepared ? self.player
                    : (self.mixTail?.prepared === prepared ? self.mixTail?.player : nil)
                guard let deck else { return }
                let t = deck.currentTime().seconds
                guard t.isFinite else { return }
                let songTime = prepared.songTime(t)
                deck.volume = self.deckVolume(for: prepared.entry.song) * max(0, min(1, curve.value(at: songTime)))
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        volumeAutomation = timer
    }

    func stopVolumeAutomation() {
        volumeAutomation?.invalidate()
        volumeAutomation = nil
    }

    // MARK: Local copy of the incoming song

    func isLocal(_ song: Song) -> Bool {
        if downloads?.localFileURL(for: song.id) != nil { return true }
        let offline = song.isYouTube ? services.isInternetOffline : services.isOffline || services.urls == nil
        let quality = song.isYouTube ? StreamQuality.original : currentQuality()
        return streamCache.contains(song.id, quality: offline ? nil : quality)
    }

    /// Starts (or moves to the front) the download of the incoming song, minutes before its transition.
    func ensureLocal(_ song: Song) {
        guard !isLocal(song), !services.isOffline,
              tracked?.resolved.kind != .streaming || tracked?.entry.song.id != song.id else { return }
        let quality = song.isYouTube ? StreamQuality.original : currentQuality()
        guard let url = streamURL(for: song, quality: quality) else { return }
        streamCache.prioritize(songId: song.id, url: url, quality: quality,
                               fileExtension: cacheExtension(for: song, quality: quality),
                               limitMB: settings.streamCacheLimitMB)
    }

    // MARK: Preview

    /// Jumps to a few seconds before the planned transition so it can be heard right away.
    func previewAutoMix() {
        guard let session = mixSession, session.phase == .planned, tracked === session.outgoing else { return }
        if !isPlaying { resume() }
        seek(to: max(0, session.a.start - 12))
    }

    var canPreviewAutoMix: Bool {
        guard let session = mixSession else { return false }
        return session.phase == .planned && tracked === session.outgoing
    }

    func autoMixShowcase() async -> [String] {
        await services.autoMix?.showcase() ?? []
    }

    func autoMixMatches(after songId: String) async -> [String] {
        await services.autoMix?.matches(after: songId) ?? []
    }

    func autoMixSummary(songId: String) async -> AutoMixTrackSummary? {
        await services.autoMix?.summary(songId: songId)
    }

    // MARK: Helpers

    func deckVolume(for song: Song) -> Float {
        _volume * replayGainFactor(for: song) * sleepFade
    }

    func applyDeckVolumes() {
        if let tail = mixTail, !tail.finished { tail.player.volume = deckVolume(for: tail.prepared.entry.song) }
        if let session = mixSession, let deck = session.deck { deck.volume = deckVolume(for: session.target.song) }
    }

    func uninstallPlayerObservers() {
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        playerObservations.forEach { $0.invalidate() }
        playerObservations = []
    }
}
