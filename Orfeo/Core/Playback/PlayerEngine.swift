import AVFoundation
import Foundation
import GRDB
import MediaPlayer
import UIKit

enum RepeatMode: String, Codable, CaseIterable, Sendable {
    case off, all, one
}

/// One slot of the play order. Stable identity so duplicates of the same song behave in lists.
struct QueueEntry: Identifiable, Hashable, Sendable {
    let id: UUID
    let song: Song
    init(song: Song) {
        self.init(song: song, id: UUID())
    }

    init(song: Song, id: UUID) {
        self.id = id
        self.song = song
    }
}

struct ResolvedSource {
    var url: URL
    var kind: AudioSource
    var quality: StreamQuality?
    var description: String
    /// Request headers the source requires (YouTube stream URLs are bound to the client's User-Agent).
    var headers: [String: String]? = nil
}

/// An AVPlayerItem prepared for one queue entry, plus the observers watching it.
@MainActor
final class PreparedItem {
    let item: AVPlayerItem
    let entry: QueueEntry
    let resolved: ResolvedSource
    var networkChangeCount: Int?
    var observations: [NSKeyValueObservation] = []
    /// AutoMix gain/filter automation, applied by the item's audio tap.
    let automation = MixAutomation()
    var tapRequested = false
    var tapAttached = false
    var isRadio: Bool { resolved.kind == .radio }
    /// Set when the item is an AutoMix incoming song with its blend tempo baked in (item time ≠ song time).
    var warp: TimeWarp?
    var startupTiming: PlaybackStartupTiming?
    var preparedBaseURL: URL?
    var handoffAttempt: (network: Int?, base: URL?)?
    var bufferingStartedAt: TimeInterval?
    var kicks = 0
    var lastKickUptime: TimeInterval = -.infinity
    var startedOnce = false
    var startupDeferred = false
    var startupWorkDone = false
    var readyWork: Task<Void, Never>?
    var youtubeLoader: YouTubeResourceLoader?

    deinit { readyWork?.cancel() }
    /// True until the song first plays and again after each seek: a short buffer is enough to start.
    var quickStart = true

    func songTime(_ itemTime: Double) -> Double { warp?.songTime(itemTime) ?? itemTime }
    func itemTime(_ songTime: Double) -> Double { warp?.itemTime(songTime) ?? songTime }

    init(item: AVPlayerItem, entry: QueueEntry, resolved: ResolvedSource) {
        self.item = item
        self.entry = entry
        self.resolved = resolved
    }
}

/// Gapless AVQueuePlayer engine. The logical queue lives in `order`; the player always holds at most
/// [current, next] so the next song is prepared ahead of time.
@MainActor @Observable
final class PlayerEngine {
    // MARK: Published state

    var currentSong: Song?
    var isPlaying = false
    var isBuffering = false
    /// Updated ~4 Hz; during scrubbing/seeking it reflects the requested position.
    var currentTime: TimeInterval = 0
    var duration: TimeInterval = 0
    var bufferedFraction: Double = 0
    /// Full play order (history + current + upcoming). `currentIndex` indexes into it.
    var order: [QueueEntry] = [] { didSet { queueEditRevision &+= 1 } }
    var currentIndex = 0 { didSet { if currentIndex != oldValue { queueEditRevision &+= 1 } } }
    var repeatMode: RepeatMode = .off
    var shuffleEnabled = false
    var source: AudioSource = .streaming
    var formatDescription = ""
    var lastError: String?
    var currentRadio: RadioStation?
    var isScrubbing = false
    var serverQueueAvailable = false
    var serverQueuePreview: ServerPlayQueue?
    /// The next AutoMix transition (for the preview), and why there is none when AutoMix is on but idle.
    var plannedMix: PlannedMix?
    var autoMixNote: String?
    /// The song a running station (endless similar-songs queue) was started from.
    var stationSeed: Song?
    /// Set while YouTube songs play over a library queue; offered as "Back to your queue".
    var stashedLibraryQueue: StashedQueue?
    /// One-off message for the shell to show as a toast (e.g. "Resumed at 34:12"); cleared by the shell.
    var playerNotice: String?
    @ObservationIgnored let longTrackPositions = LongTrackPositions()
    /// True from the moment the next song comes in until the previous one has faded out.
    var autoMixActive = false
    /// Songs being saved for playback right now (stream cache), for the transfers indicator.
    var cacheTransfers: [CacheTransfer] = []
    var _volume: Float = 1

    var volume: Float {
        get { _volume }
        set {
            _volume = min(max(newValue, 0), 1)
            applyVolume()
        }
    }

    // MARK: Derived

    var upcoming: [QueueEntry] {
        guard currentIndex + 1 < order.count else { return [] }
        return Array(order[(currentIndex + 1)...])
    }
    var queue: [Song] { upcoming.map(\.song) }
    var history: [Song] {
        guard currentIndex > 0, currentIndex <= order.count else { return [] }
        return order[..<currentIndex].map(\.song)
    }
    var hasNext: Bool { nextExplicitIndex() != nil }
    var currentEntry: QueueEntry? { order.indices.contains(currentIndex) ? order[currentIndex] : nil }

    // MARK: Collaborators

    let streamCache = StreamCache()
    let scrobbler = Scrobbler()
    let sleepTimer = SleepTimer()

    @ObservationIgnored var services = PlaybackServices()
    @ObservationIgnored weak var downloads: DownloadManager?
    @ObservationIgnored let nowPlaying = NowPlayingCenter()
    @ObservationIgnored let audioSession = AudioSessionController(session: .sharedInstance())
    @ObservationIgnored var remote: RemoteCommands?
    @ObservationIgnored let queueStore = PlayQueueStore()
    @ObservationIgnored var onStarChanged: ((_ songId: String, _ starred: Bool) -> Void)?
    @ObservationIgnored var onSeekFinished: ((TimeInterval) -> Void)?

    // MARK: Internals (internal access: used by extensions in other files)

    @ObservationIgnored var player = AVQueuePlayer()
    @ObservationIgnored var tracked: PreparedItem?

    /// Loudness (RMS, 0…1) of the playing item, or nil when no tap measures it (streams, YouTube).
    var audioLevel: Float? {
        guard let tracked, tracked.tapAttached else { return nil }
        return tracked.automation.level
    }
    @ObservationIgnored var nextPrepared: PreparedItem?
    @ObservationIgnored var originalOrder: [QueueEntry] = []
    @ObservationIgnored var userWantsPlaying = false
    @ObservationIgnored var failedEntryIds: Set<UUID> = []
    @ObservationIgnored var consecutiveFailures = 0
    @ObservationIgnored var scrobbleBegun = false
    @ObservationIgnored var sleepFade: Float = 1
    @ObservationIgnored var endOfSongArmed = false
    @ObservationIgnored var seekGeneration = 0
    @ObservationIgnored var seekTarget: TimeInterval?
    @ObservationIgnored var lastTickUptime: TimeInterval = ProcessInfo.processInfo.systemUptime
    @ObservationIgnored var lastPositionSave: TimeInterval = 0
    @ObservationIgnored var queueSaveTask: Task<Void, Never>?
    @ObservationIgnored var serverSaveTask: Task<Void, Never>?
    @ObservationIgnored var timeObserver: Any?
    @ObservationIgnored var playerObservations: [NSKeyValueObservation] = []
    @ObservationIgnored var notificationTokens: [NSObjectProtocol] = []
    @ObservationIgnored var localSavedAt: Date?
    @ObservationIgnored var spareDeck = AVQueuePlayer()
    @ObservationIgnored var mixSession: MixSession?
    @ObservationIgnored var mixTail: MixTail?
    @ObservationIgnored var retempoJob: RetempoJob?
    @ObservationIgnored var autoMixPlanTask: Task<Void, Never>?
    @ObservationIgnored var lastPrefetchSignature = ""
    @ObservationIgnored var volumeAutomation: Timer?
    /// Keeps transitions moving when the outgoing deck stalls (its time observer then stops firing).
    @ObservationIgnored var mixClock: Timer?
    @ObservationIgnored var lastSavedQueueSignature: QueueSignature?
    @ObservationIgnored var savedQueueRevision: UUID?
    @ObservationIgnored var queueEditRevision = 0
    @ObservationIgnored var serverQueuePreviewRevision: Int?
    @ObservationIgnored var serverQueuePreviewEndpoint: URL?
    @ObservationIgnored var serverQueuePreviewActivation: Int?
    @ObservationIgnored var isInterrupted = false
    /// Cold-launch play tap is waiting for the server address; a second tap pauses instead of being swallowed.
    @ObservationIgnored var isAwaitingAddress = false
    @ObservationIgnored let watchdog = PlaybackWatchdog()
    @ObservationIgnored var interruptionPreventsResume = false
    @ObservationIgnored var lastPlaybackStartedAt: TimeInterval?
    @ObservationIgnored var lastUserPauseRevision = 0
    @ObservationIgnored var playbackLoadRevision = 0
    @ObservationIgnored var stationRefillTask: Task<Void, Never>?
    @ObservationIgnored var queueRestoreTask: Task<Void, Never>?
    @ObservationIgnored var youTubePrefetchTask: Task<Void, Never>?
    @ObservationIgnored var prefetchedYouTubeID: String?
    @ObservationIgnored var stationDatabase: DatabaseWriter?

    var settings: PlaybackSettings { services.settings }
    var playbackAllowed: Bool {
        userWantsPlaying && !isInterrupted && !interruptionPreventsResume && !DuetMedia.movieHasFocus
    }

    var pendingStartup: PlaybackStartupTiming?

    func beginPlayback(startingAt intent: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        pendingStartup = PlaybackStartupTiming(intent: intent)
        userWantsPlaying = true
        interruptionPreventsResume = false
        lastPlaybackStartedAt = ProcessInfo.processInfo.systemUptime
        DuetMedia.shared.musicStartedPlaying()
        if playbackAllowed { audioSession.activate() }
    }

    init() {
        sleepTimer.player = self
        installPlayerObservers()
        installItemNotifications()
        wireAudioSession()
        watchdog.start(engine: self)
        remote = RemoteCommands(engine: self)
        streamCache.onActivity = { [weak self] transfers in
            Task { @MainActor in
                guard let self, self.cacheTransfers != transfers else { return }
                self.cacheTransfers = transfers
                self.refreshGaplessNextIfCached()
            }
        }
        streamCache.onFailure = { [weak self] message in
            Task { @MainActor in
                guard let self, self.lastError != message else { return }
                self.report(message)
            }
        }
        notificationTokens.append(NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.appDidEnterBackground() }
        })
    }

    /// Wire collaborators and restore the saved queue (paused). Call once at launch after the database is ready.
    func configure(services: PlaybackServices, downloads: DownloadManager, database: DatabaseWriter, accountId: String) {
        self.services = services
        audioSession.updateRoutePreference()
        self.downloads = downloads
        nowPlaying.artwork = services.artwork
        queueStore.setAccount(accountId)
        let cacheGeneration = streamCache.configure(database: database, accountId: accountId)
        stationDatabase = database
        scrobbler.configure(services: services, database: database)
        applyVolume()
        applyAudioEffects()
        let revision = playbackLoadRevision
        let queueRevision = queueEditRevision
        let cache = streamCache
        queueRestoreTask?.cancel()
        let snapshotTask = Task.detached(priority: .utility) { [queueStore] in
            queueStore.loadSnapshot(accountId: accountId)
        }
        queueRestoreTask = Task { [weak self, weak downloads] in
            async let cacheReady: Void = cache.restoreIndex(database: database, generation: cacheGeneration)
            let snapshot = await snapshotTask.value
            await downloads?.waitForLocalIndex()
            await cacheReady
            guard !Task.isCancelled, let self else { return }
            if self.playbackLoadRevision == revision, self.queueEditRevision == queueRevision {
                self.restoreSavedQueue(snapshot)
            } else {
                self.watchdog.connectivityChanged()
                self.prepareNext()
                self.syncCache()
            }
            self.queueRestoreTask = nil
            Task { [weak self] in await self?.checkServerQueue() }
        }
    }

    /// A non-active account was removed: delete its saved queue and cached songs.
    func purgeAccountStorage(accountId: String) {
        queueStore.purge(accountId: accountId)
        streamCache.purge(accountId: accountId)
    }

    /// Launch sweep of per-account queue files and stream cache folders whose account no longer exists.
    func sweepOrphanedAccountStorage(keeping accountIds: Set<String>) {
        queueStore.sweepOrphanedAccounts(keeping: accountIds)
        streamCache.sweepOrphanedAccounts(keeping: accountIds)
    }

    /// Call before the active account's session is torn down (logout or switch): stops playback, releases the
    /// account's database and empties the in-memory queue so the next account restores its own.
    /// `clearPersistedQueue` deletes the account's saved queue (signing out); otherwise it is saved for next time.
    func deactivate(clearPersistedQueue: Bool) {
        let restoringQueue = queueRestoreTask != nil
        queueRestoreTask?.cancel()
        queueRestoreTask = nil
        pendingStartup = nil
        isAwaitingAddress = false
        isScrubbing = false
        audioSession.cancelActivation()
        queueSaveTask?.cancel()
        queueSaveTask = nil
        serverSaveTask?.cancel()
        serverSaveTask = nil
        stationRefillTask?.cancel()
        stationRefillTask = nil
        autoMixPlanTask?.cancel()
        autoMixPlanTask = nil
        if clearPersistedQueue {
            queueStore.removeAll()
        } else if !restoringQueue || !order.isEmpty {
            saveQueueNow(synchronous: true)
        }
        queueStore.setAccount(nil)
        userWantsPlaying = false
        releaseStartupWork()
        stopPlayer()
        scrobbler.end()
        scrobbler.deactivate()
        streamCache.deactivate()
        stationDatabase = nil
        order = []
        originalOrder = []
        currentIndex = 0
        currentSong = nil
        currentRadio = nil
        stationSeed = nil
        stashedLibraryQueue = nil
        plannedMix = nil
        duration = 0
        currentTime = 0
        bufferedFraction = 0
        formatDescription = ""
        failedEntryIds = []
        consecutiveFailures = 0
        watchdog.resetAccount()
        lastPlaybackStartedAt = nil
        shuffleEnabled = false
        repeatMode = .off
        playerNotice = nil
        lastError = nil
        localSavedAt = nil
        lastSavedQueueSignature = nil
        savedQueueRevision = nil
        queueEditRevision &+= 1
        serverQueueAvailable = false
        serverQueuePreview = nil
        serverQueuePreviewRevision = nil
        serverQueuePreviewEndpoint = nil
        serverQueuePreviewActivation = nil
        nowPlaying.clear()
        remote?.refresh()
    }

    /// Call when `services.artwork` / `services.urls` / `services.server` were replaced.
    func servicesDidChange() {
        remote?.refresh()
        nowPlaying.artwork = services.artwork
        if !services.isOffline { scrobbler.flushPending() }
        if !isAwaitingAddress, !services.isOffline, !DuetMedia.movieHasFocus, !isInterrupted,
           let tracked, trackedStreamIsStale() {
            if playbackAllowed {
                watchdog.tryHandoff(tracked, engine: self, reason: "server address changed")
            } else if !userWantsPlaying, !watchdog.hasFailure, !isScrubbing, seekTarget == nil {
                load(index: currentIndex, autoplay: false, startAt: elapsedNow(), silent: true)
            }
        }
        checkNextPreparedAddress()
    }

    /// The current item streams from a server address that is no longer the resolved one.
    func trackedStreamIsStale() -> Bool {
        guard let tracked, tracked.resolved.kind == .streaming, !tracked.entry.song.isYouTube else { return false }
        return sourceUsesOldAddress(tracked)
    }

    /// Call when settings changed (ReplayGain, gapless, quality...).
    func settingsDidChange() {
        audioSession.updateRoutePreference()
        watchdog.connectivityChanged()
        remote?.refresh()
        applyVolume()
        applyAudioEffects()
        if tracked != nil { prepareNext() }
        applySpeed()
        syncCache()
        refillStationIfNeeded()
    }

    /// Pushes the EQ to the audio taps; songs already loaded get a tap when the EQ is switched on.
    func applyAudioEffects() {
        Equalizer.apply(enabled: settings.eqEnabled, gains: settings.eqGains)
        guard settings.eqEnabled else { return }
        if let tracked { attachTap(tracked) }
        if let nextPrepared { attachTap(nextPrepared) }
    }

    /// Playback speed (pitch kept). Transitions own the rate while they run, so it applies once they are over.
    func applySpeed() {
        guard mixTail == nil, mixSession.map({ $0.phase == .planned }) ?? true else { return }
        let speed = settings.playbackSpeed
        if settings.speedChanged { tracked?.item.audioTimePitchAlgorithm = .spectral }
        guard abs(player.defaultRate - speed) > 0.0001 else { return }
        player.defaultRate = speed
        if player.rate > 0 {
            player.rate = speed
            nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: Double(speed))
        }
    }

    /// Call when connectivity changed: re-prepares the next item and flushes pending scrobbles.
    func networkDidChange() {
        remote?.refresh()
        watchdog.connectivityChanged()
        if isBuffering, let tracked {
            watchdog.tryHandoff(tracked, engine: self, reason: "network path changed while buffering")
        }
        if let next = nextPrepared,
           (next.entry.song.isYouTube ? services.isInternetOffline : services.isOffline),
           next.resolved.kind == .streaming {
            prepareNext()
        } else if nextPrepared == nil, tracked != nil {
            prepareNext()
        }
        checkNextPreparedAddress()
        if !services.isOffline { scrobbler.flushPending() }
        syncCache()
    }

    // MARK: Transport

    func play(_ songs: [Song], startAt: Int? = nil, shuffle: Bool = false) {
        guard !songs.isEmpty else { return }
        let intent = ProcessInfo.processInfo.systemUptime
        stashLibraryQueue(replacingWith: songs)
        let entries = songs.map(QueueEntry.init)
        endStation()
        currentRadio = nil
        failedEntryIds = []
        consecutiveFailures = 0
        shuffleEnabled = shuffle
        let start = min(max(startAt ?? (shuffle ? Int.random(in: 0..<entries.count) : 0), 0), entries.count - 1)
        originalOrder = entries
        if shuffle {
            var rest = entries
            let first = rest.remove(at: start)
            order = [first] + rest.shuffled()
            currentIndex = 0
        } else {
            order = entries
            currentIndex = start
        }
        beginPlayback(startingAt: intent)
        load(index: currentIndex, autoplay: true)
        saveQueueNow()
    }

    func playRadio(_ station: RadioStation) {
        let intent = ProcessInfo.processInfo.systemUptime
        guard let url = URL(string: station.streamUrl) else {
            report("Invalid radio stream address for \(station.name).")
            return
        }
        endStation()
        if services.isInternetOffline {
            report("Radio isn't available offline.")
            return
        }
        remote?.cancelSeeking()
        let song = Song(id: "radio:\(station.id)", title: station.name, artist: "Live Radio")
        let entry = QueueEntry(song: song)
        currentRadio = station
        order = [entry]
        originalOrder = [entry]
        currentIndex = 0
        shuffleEnabled = false
        beginPlayback(startingAt: intent)
        let resolved = ResolvedSource(url: url, kind: .radio, quality: nil, description: "Live Radio")
        activate(entry: entry, resolved: resolved, autoplay: true, startAt: 0)
        remote?.refresh()
    }

    var showsPauseControl: Bool { isPlaying || isBuffering }

    func togglePlayPause() {
        if showsPauseControl {
            pause()
        } else {
            resume()
        }
    }

    func pause() {
        userWantsPlaying = false
        lastUserPauseRevision &+= 1
        suspendPlayback()
        savePositionNow()
        scheduleServerSave(immediate: false)
    }

    func suspendPlayback() {
        pendingStartup = nil
        tracked?.startupTiming = nil
        playbackLoadRevision += 1
        isAwaitingAddress = false
        releaseStartupWork()
        audioSession.cancelActivation()
        watchdog.cancelWork()
        remote?.cancelSeeking()
        settleRetempo()
        player.pause()
        pauseAutoMixDecks()
        isPlaying = false
        isBuffering = false
        nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: 0, state: .paused)
    }

    func resume() {
        guard !order.isEmpty else { return }
        let wasPlaying = player.timeControlStatus == .playing
        if !userWantsPlaying, let entry = currentEntry { failedEntryIds.remove(entry.id) }
        beginPlayback()
        guard playbackAllowed, !isAwaitingAddress, !watchdog.hasActiveWork else { return }
        if tracked == nil || watchdog.hasFailure || tracked?.item.status == .failed {
            watchdog.connectivityChanged()
            if let tracked {
                isBuffering = true
                if !watchdog.hasFailure { handleFailure(tracked) }
            } else {
                retryWaitingPlayback()
            }
            return
        }
        let startup = takeStartupTiming()
        if let tracked, !wasPlaying {
            beginStartupTiming(for: tracked, timing: startup, at: elapsedNow())
        }
        if let tracked, tracked.resolved.kind == .streaming, !tracked.entry.song.isYouTube, services.isResolvingAddress?() == true {
            let loadRevision = playbackLoadRevision
            let activation = AppModel.shared?.accountActivation
            isAwaitingAddress = true
            isBuffering = true
            Task { @MainActor [weak self, weak tracked] in
                guard let self, let tracked else { return }
                PlaybackLog.logger.info("Cold launch: waiting up to 5s for address resolution before playing")
                await self.services.waitForAddressResolution?(5.0)
                guard self.isAwaitingAddress, self.playbackLoadRevision == loadRevision else { return }
                self.isAwaitingAddress = false
                self.isBuffering = false
                guard self.tracked === tracked, self.playbackLoadRevision == loadRevision,
                      AppModel.shared?.accountActivation == activation, self.playbackAllowed else { return }
                if self.sourceUsesOldAddress(tracked) {
                    PlaybackLog.logger.info("Cold launch: reloading current song with newly resolved address")
                    var timing = startup
                    timing.addressResolved = ProcessInfo.processInfo.systemUptime
                    self.load(index: self.currentIndex, autoplay: true, startAt: self.currentTime,
                              waitForAddress: false, timing: timing)
                    return
                }
                tracked.startupTiming?.addressResolved = ProcessInfo.processInfo.systemUptime
                tracked.startupTiming?.playRequested = ProcessInfo.processInfo.systemUptime
                if !tracked.startupWorkDone { self.holdBackgroundCaching(for: tracked) }
                if !self.resumeAutoMixDecks() { self.player.play() }
                self.isPlaying = true
                let rate = self.isBuffering ? 0.0 : 1.0
                self.nowPlaying.updatePlayback(elapsed: self.elapsedNow(), rate: rate, state: .playing)
            }
            return
        }
        if trackedStreamIsStale() {
            PlaybackLog.logger.info("Resume: reloading current song with the newly resolved address")
            load(index: currentIndex, autoplay: true, startAt: seekTarget ?? elapsedNow(), timing: startup)
            return
        }
        if let tracked, !tracked.startupWorkDone { holdBackgroundCaching(for: tracked) }
        tracked?.startupTiming?.playRequested = ProcessInfo.processInfo.systemUptime
        if !resumeAutoMixDecks() { player.play() }
        isPlaying = true
        let rate = isBuffering ? 0.0 : 1.0
        nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: rate, state: .playing)
    }

    func next() {
        guard !order.isEmpty, currentRadio == nil else { return }
        let intent = ProcessInfo.processInfo.systemUptime
        remote?.cancelSeeking()
        // Skipping mid-blend finishes it: the incoming song simply carries on alone.
        if let session = mixSession, session.phase == .mixing {
            settleAutoMix(keepIncoming: true)
            return
        }
        if let session = mixSession { cancelMix(reprepare: session.phase != .planned) }
        if mixTail != nil { settleAutoMix(keepIncoming: true) }
        guard let target = nextExplicitIndex() else {
            finishQueue()
            return
        }
        beginPlayback(startingAt: intent)
        // Fast path: the gapless next item is already prepared.
        if playbackAllowed, repeatMode != .one, let prepared = nextPrepared, order.indices.contains(target),
           order[target].id == prepared.entry.id {
            player.advanceToNextItem()
            player.play()
            isPlaying = true
            // currentTime stays: publishCurrent records the outgoing long-track position from it, then resets it.
            promoteNext()
            return
        }
        load(index: target, autoplay: true)
    }

    func previous() {
        guard !order.isEmpty, currentRadio == nil else { return }
        let intent = ProcessInfo.processInfo.systemUptime
        remote?.cancelSeeking()
        if mixSession != nil { cancelMix(reprepare: false) }
        if mixTail != nil { settleAutoMix(keepIncoming: true) }
        if elapsedNow() > 3 || (currentIndex == 0 && repeatMode != .all) {
            seek(to: 0)
            return
        }
        let target = currentIndex > 0 ? currentIndex - 1 : order.count - 1
        beginPlayback(startingAt: intent)
        load(index: target, autoplay: true, scanBackward: true)
    }

    // MARK: Seeking

    func seek(to time: TimeInterval) {
        guard let tracked, !tracked.isRadio else { return }
        settleRetempo()
        if mixTail != nil { settleAutoMix(keepIncoming: true) }
        if let session = mixSession, session.phase != .planned || session.aTempo != .pending {
            cancelMix(reprepare: false)     // also restores A's own tempo if it had started easing
            prepareNext()                   // re-plans: the blend happens again when the song gets there
        }
        let target = max(0, duration > 0 ? min(time, duration) : time)
        seekGeneration += 1
        let generation = seekGeneration
        seekTarget = target
        watchdog.cancelWork()
        currentTime = target
        tracked.quickStart = true
        tracked.kicks = 0
        tracked.lastKickUptime = -.infinity
        player.seek(to: CMTime(seconds: tracked.itemTime(target), preferredTimescale: 600_000),
                    toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] finished in
            Task { @MainActor in
                guard let self, self.seekGeneration == generation else { return }
                self.seekTarget = nil
                if finished {
                    let rate = (self.isPlaying && !self.isBuffering) ? 1.0 : 0.0
                    self.nowPlaying.updatePlayback(elapsed: self.currentTime, rate: rate)
                    self.onSeekFinished?(self.currentTime)
                }
            }
        }
    }

    /// Scrubbing API for sliders: ticks stop overwriting `currentTime` until `endScrubbing`.
    func beginScrubbing() {
        isScrubbing = true
        watchdog.cancelWork()
    }
    func scrub(to time: TimeInterval) { currentTime = max(0, duration > 0 ? min(time, duration) : time) }
    func endScrubbing(at time: TimeInterval) {
        isScrubbing = false
        seek(to: time)
    }

    // MARK: Repeat / star

    func cycleRepeat() {
        switch repeatMode {
        case .off: setRepeat(.all)
        case .all: setRepeat(.one)
        case .one: setRepeat(.off)
        }
    }

    func setRepeat(_ mode: RepeatMode) {
        guard repeatMode != mode else { return }
        repeatMode = mode
        prepareNext()
        remote?.refresh()
        saveQueueSoon()
        refillStationIfNeeded()
    }

    func toggleStarCurrent() {
        guard let song = currentSong, currentRadio == nil, let server = services.server else { return }
        let starred = song.starred == nil
        updateCurrentSong { $0.starred = starred ? Date() : nil }
        onStarChanged?(song.id, starred)
        Task {
            do {
                try await server.setStarred(songId: song.id, starred: starred)
            } catch {
                PlaybackLog.logger.error("Star failed: \(error.localizedDescription)")
                await MainActor.run {
                    self.updateCurrentSong { $0.starred = starred ? nil : Date() }
                    self.onStarChanged?(song.id, !starred)
                    self.report("Couldn't update favorite: \(error.localizedDescription)")
                }
            }
        }
    }

    /// Reflect an external star change (e.g. from a list) in the current song / lock screen.
    func songStarChanged(songId: String, starred: Bool) {
        guard currentSong?.id == songId, (currentSong?.starred != nil) != starred else { return }
        updateCurrentSong { $0.starred = starred ? Date() : nil }
    }

    private func updateCurrentSong(_ change: (inout Song) -> Void) {
        guard var song = currentSong else { return }
        change(&song)
        currentSong = song
        remote?.refresh()
    }

    // MARK: Sleep timer hooks

    func setSleepFade(_ factor: Float) {
        sleepFade = min(max(factor, 0), 1)
        applyVolume()
    }

    func armEndOfSongPause(_ armed: Bool) {
        endOfSongArmed = armed
        if tracked != nil { prepareNext() }
    }

    // MARK: Volume / ReplayGain

    func applyVolume() {
        let gain = currentSong.map { replayGainFactor(for: $0) } ?? 1
        player.volume = _volume * gain * sleepFade
        applyDeckVolumes()
    }

    func replayGainFactor(for song: Song) -> Float {
        let mode = settings.replayGain
        guard mode != .off, currentRadio == nil, let rg = song.replayGain else { return 1 }
        let gain: Double?
        let peak: Double?
        switch mode {
        case .album:
            gain = rg.albumGain ?? rg.trackGain
            peak = rg.albumGain != nil ? rg.albumPeak : rg.trackPeak
        case .track:
            gain = rg.trackGain ?? rg.albumGain
            peak = rg.trackGain != nil ? rg.trackPeak : rg.albumPeak
        case .off:
            return 1
        }
        guard let gain else { return 1 }
        var linear = pow(10, gain / 20)
        if let peak, peak > 0 { linear = min(linear, 1 / peak) }
        // AVPlayer can't amplify beyond unity; clamp to a sane floor too.
        return Float(min(max(linear, 0.05), 1))
    }

    // MARK: Errors

    func report(_ message: String) {
        PlaybackLog.logger.error("\(message)")
        lastError = message
    }

    func clearError() { lastError = nil }

    // MARK: Elapsed helper

    func elapsedNow() -> TimeInterval {
        guard let tracked, player.currentItem === tracked.item else { return currentTime }
        let t = player.currentTime().seconds
        return t.isFinite && t >= 0 ? tracked.songTime(t) : currentTime
    }
}
