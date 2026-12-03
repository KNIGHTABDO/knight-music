import AVFoundation
import Foundation

/// Samples the deck independently of AVPlayer's clock, which stops on a stall.
@MainActor
final class PlaybackWatchdog {
    enum FailureKind: String {
        case network, expiredURL, decode, other
    }

    private struct Failure {
        let position: TimeInterval
        let message: String
        let kind: FailureKind
    }

    private var loop: Task<Void, Never>?
    private var work: Task<Void, Never>?
    private var generation = 0
    private var entryID: UUID?
    private var failure: Failure?
    private var attempts = 0
    private let backoff: [TimeInterval] = [0.5, 1, 2, 4]
    private var sample: (time: TimeInterval, position: TimeInterval)?
    private var stalledFor: TimeInterval = 0
    private var progressingFor: TimeInterval = 0
    private var rung = 0
    private var retryProbeTime: TimeInterval?
    private var stalledNotification = false
    private var nextSourceCheck: TimeInterval?
    private var delayedPreparation: (id: UUID, until: TimeInterval)?
    private var handoffHistory: [UUID: [TimeInterval]] = [:]

    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
    var hasFailure: Bool { failure != nil }
    var hasActiveWork: Bool { work != nil }
    var isRecovering: Bool { hasFailure || nextSourceCheck != nil || work != nil }

    func start(engine: PlayerEngine) {
        loop = Task { [weak self, weak engine] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
                guard let self, let engine else { return }
                self.tick(engine)
            }
        }
    }

    func cancelWork() {
        generation &+= 1
        work?.cancel()
        work = nil
        sample = nil
        progressingFor = 0
    }

    func itemChanged() {
        cancelWork()
        failure = nil
        nextSourceCheck = nil
        stalledNotification = false
    }

    func resetAccount() {
        itemChanged()
        entryID = nil
        attempts = 0
        resetStall()
        delayedPreparation = nil
        handoffHistory.removeAll()
    }

    func didActivate(_ id: UUID) {
        select(id)
        if rung == 4 { retryProbeTime = now + 8 }
    }

    func waitForSource(immediate: Bool) {
        nextSourceCheck = now + (immediate ? 0 : 20)
    }

    func connectivityChanged() {
        if nextSourceCheck != nil { nextSourceCheck = now }
    }

    func noteStall() { stalledNotification = true }

    func deferPreparation(_ id: UUID) {
        delayedPreparation = (id, now + 4)
    }

    func canPrepare(_ id: UUID) -> Bool {
        guard let delayedPreparation, delayedPreparation.id == id else { return true }
        return now >= delayedPreparation.until
    }

    func recordFailure(_ item: PreparedItem, position: TimeInterval, message: String,
                       kind: FailureKind, engine: PlayerEngine) {
        select(item.entry.id)
        if let existing = failure, existing.kind != .other || kind == .other { return }
        let failure = Failure(position: position, message: message, kind: kind)
        self.failure = failure
        if canRecover(engine), work == nil {
            if !tryHandoff(item, engine: engine, reason: "item failed after a network or address change") {
                recoverFailure(failure, item: item, engine: engine)
            }
        }
    }

    /// Use the same generation and task slot as stall recovery. A failure delivered during the
    /// address lookup stays recorded until this reload succeeds or the normal failure ladder takes over.
    @discardableResult
    func tryHandoff(_ item: PreparedItem, engine: PlayerEngine, reason: String) -> Bool {
        guard work == nil, canRecover(engine), item === engine.tracked,
              item.resolved.kind == .streaming, !item.entry.song.isYouTube else { return false }
        let network = engine.services.networkChangeCount?()
        let base = engine.services.currentBaseURL?()
        guard network != item.networkChangeCount || base != item.preparedBaseURL || engine.sourceUsesOldAddress(item) else {
            return false
        }
        if let tried = item.handoffAttempt, tried.network == network, tried.base == base { return false }

        let entry = item.entry
        if let local = engine.resolve(entry.song), local.kind == .downloaded || local.kind == .cached {
            PlaybackLog.logger.info("Handoff retry for \(entry.song.title): switching to the local copy")
            engine.activate(entry: entry, resolved: local, autoplay: true, startAt: failure?.position ?? engine.elapsedNow())
            engine.checkNextPreparedAddress()
            return true
        }

        let time = now
        handoffHistory = handoffHistory.compactMapValues { attempts in
            let recent = attempts.filter { time - $0 < 60 }
            return recent.isEmpty ? nil : recent
        }
        let recent = handoffHistory[entry.id] ?? []
        guard recent.count < 2 else { return false }
        startWork(engine) { [weak self, weak item] engine, valid in
            guard let self, let item, valid(), engine.tracked === item else { return }
            self.handoffHistory[entry.id] = recent + [self.now]
            PlaybackLog.logger.info("Handoff retry \(recent.count + 1)/2 for \(entry.song.title): \(reason)")
            _ = await engine.services.reresolveAddress?()
            guard valid(), engine.tracked === item else { return }
            item.handoffAttempt = (network, engine.services.currentBaseURL?())
            guard let resolved = engine.resolve(entry.song),
                  resolved.kind != .streaming || engine.services.currentBaseURL?() != nil else { return }
            engine.activate(entry: entry, resolved: resolved, autoplay: true,
                            startAt: self.failure?.position ?? engine.elapsedNow())
            engine.checkNextPreparedAddress()
        }
        return true
    }

    private func select(_ id: UUID) {
        guard entryID != id else { return }
        entryID = id
        attempts = 0
        resetStall()
    }

    private func resetStall() {
        stalledFor = 0
        progressingFor = 0
        rung = 0
        retryProbeTime = nil
        stalledNotification = false
    }

    private func canRecover(_ engine: PlayerEngine) -> Bool {
        engine.playbackAllowed && !engine.isScrubbing && engine.seekTarget == nil && !engine.isAwaitingAddress
            && engine.retempoJob == nil && (engine.mixTail?.finished ?? true)
            && (engine.mixSession.map { $0.phase != .scheduled && $0.phase != .mixing } ?? true)
    }

    private func tick(_ engine: PlayerEngine) {
        guard canRecover(engine) else {
            sample = nil
            progressingFor = 0
            return
        }
        if let delayedPreparation, now >= delayedPreparation.until {
            self.delayedPreparation = nil
            if engine.nextPrepared == nil, engine.tracked != nil, failure == nil {
                engine.prepareGaplessNext()
            }
        }
        guard work == nil else { return }
        guard let item = engine.tracked else {
            if let nextSourceCheck, now >= nextSourceCheck { retryUnavailableSource(engine) }
            return
        }
        select(item.entry.id)
        if let failure {
            if !tryHandoff(item, engine: engine, reason: "deferred item failure") {
                recoverFailure(failure, item: item, engine: engine)
            }
            return
        }
        if engine.isBuffering, let startedAt = item.bufferingStartedAt, now - startedAt > 6,
           tryHandoff(item, engine: engine, reason: "buffering stalled after a network or address change") { return }
        guard engine.player.currentItem == nil || engine.player.currentItem === item.item else { return }
        let position = engine.elapsedNow()
        let time = now
        let previous = sample
        sample = (time, position)
        guard let previous else { return }
        let delta = min(time - previous.time, 2)
        if position > previous.position + 0.05 {
            progressingFor += delta
            if progressingFor >= 5 {
                resetStall()
                attempts = 0
                engine.consecutiveFailures = 0
            }
            return
        }

        progressingFor = 0
        guard item.resolved.kind == .streaming else { return }
        let starved = stalledNotification || engine.player.timeControlStatus != .playing || !item.item.isPlaybackLikelyToKeepUp
        // A deck can also report .playing with a frozen timebase.
        stalledFor += delta
        if stalledFor >= 45, rung < 4 || retryProbeTime.map({ time >= $0 }) == true {
            rung = 4
            retryProbeTime = nil
            engine.finishFailedItem(item, position: position, message: "The stream stopped responding.", permanent: false)
        } else if stalledFor >= 20, rung < 3 {
            rung = 3
            reload(item, engine: engine, position: position, fallback: true)
        } else if stalledFor >= 8, rung < 2 {
            rung = 2
            reload(item, engine: engine, position: position, fallback: false)
        } else if stalledFor >= 3, rung == 0 {
            rung = 1
            PlaybackLog.logger.info("Stalled stream: asking the deck to play again (buffering=\(starved))")
            engine.player.play()
        }
    }

    private func recoverFailure(_ failure: Failure, item: PreparedItem, engine: PlayerEngine) {
        if failure.kind == .decode || attempts >= backoff.count {
            engine.finishFailedItem(item, position: failure.position, message: failure.message,
                                    permanent: failure.kind == .decode)
            return
        }
        let delay = backoff[attempts]
        reload(item, engine: engine, position: failure.position,
               fallback: rung >= 3 && failure.kind != .expiredURL, delay: delay,
               refreshAddress: failure.kind == .network || failure.kind == .expiredURL)
    }

    private func reload(_ item: PreparedItem, engine: PlayerEngine, position: TimeInterval,
                        fallback: Bool, delay: TimeInterval = 0, refreshAddress: Bool = false) {
        let entry = item.entry
        startWork(engine) { [weak self, weak item] engine, valid in
            if delay > 0 {
                do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            }
            guard let self, let item, valid(), engine.tracked === item else { return }
            if delay > 0 { self.attempts += 1 }
            if let id = entry.song.youTubeVideoId {
                await YouTubeMusic.shared.invalidate(videoId: id)
            } else if item.resolved.kind == .streaming, !engine.services.isInternetOffline {
                let addressChanged = engine.sourceUsesOldAddress(item)
                if engine.services.isOffline || addressChanged || (refreshAddress && self.attempts == 1)
                    || engine.services.networkChangeCount?() != item.networkChangeCount {
                    _ = await engine.services.reresolveAddress?()
                }
            }
            guard valid(), engine.tracked === item else { return }
            if item.resolved.kind == .cached { engine.streamCache.remove(songId: entry.song.id) }
            let resolved = item.isRadio ? item.resolved : engine.recoverySource(for: entry.song, fallback: fallback)
            guard let resolved, !item.isRadio || !engine.services.isInternetOffline else { return }
            PlaybackLog.logger.info("Reloading \(entry.song.title) at \(position)s (fallback=\(fallback))")
            engine.activate(entry: entry, resolved: resolved, autoplay: true, startAt: position)
        }
    }

    private func retryUnavailableSource(_ engine: PlayerEngine) {
        guard let entry = engine.currentEntry else { return }
        nextSourceCheck = now + 20
        if engine.services.isInternetOffline,
           engine.currentRadio != nil || !engine.order.contains(where: { engine.isPlayable($0.song) }) { return }
        startWork(engine) { engine, valid in
            if engine.currentRadio == nil, !entry.song.isYouTube, !engine.isPlayable(entry.song),
               !engine.services.isInternetOffline {
                _ = await engine.services.reresolveAddress?()
            }
            guard valid() else { return }
            engine.retryWaitingPlayback()
        }
    }

    private func startWork(_ engine: PlayerEngine,
                           operation: @escaping @MainActor (PlayerEngine, @MainActor () -> Bool) async -> Void) {
        guard work == nil else { return }
        let generation = self.generation
        let revision = engine.playbackLoadRevision
        let seek = engine.seekGeneration
        let account = AppModel.shared?.accountActivation
        let entry = engine.currentEntry?.id
        work = Task { [weak self, weak engine] in
            guard let self, let engine else { return }
            defer {
                if self.generation == generation { self.work = nil }
            }
            await operation(engine) {
                !Task.isCancelled && self.generation == generation && engine.playbackLoadRevision == revision
                    && engine.seekGeneration == seek && AppModel.shared?.accountActivation == account
                    && engine.currentEntry?.id == entry && self.canRecover(engine)
            }
        }
    }

    static func classify(_ error: Error?, httpStatus: Int?) -> FailureKind {
        if case .http(let status)? = error as? YouTubeError, status == 403 || status == 410 { return .expiredURL }
        if httpStatus == 403 || httpStatus == 410 { return .expiredURL }
        guard let error else { return .other }
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain { return .network }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? Error {
            let kind = classify(underlying, httpStatus: nil)
            if kind != .other { return kind }
        }
        guard nsError.domain == AVFoundationErrorDomain else { return .other }
        switch AVError.Code(rawValue: nsError.code) {
        case .decodeFailed, .decoderNotFound, .fileFormatNotRecognized, .formatUnsupported, .operationNotSupportedForAsset:
            return .decode
        default:
            return .other
        }
    }
}
