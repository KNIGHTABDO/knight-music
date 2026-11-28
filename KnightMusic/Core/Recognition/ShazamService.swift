import AVFoundation
import Foundation
import GRDB

/// Owns all mic recognition. Every entry point (sheet, Control Center) goes through here because iOS gives a process
/// one AVAudioSession: two recognizers reconfiguring it is what produced the '!int' activation failures.
@MainActor
@Observable
final class ShazamService {
    enum RecognitionState: Equatable {
        case idle
        case listening
        case matched(RecognizedTrack)
        case notFound
        case error(String)
    }

    private(set) var state: RecognitionState = .idle
    private(set) var currentTrack: RecognizedTrack?

    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private var run: Task<Bool, Never>?
    @ObservationIgnored private var runToken = UUID()
    @ObservationIgnored private var runUsesActivity = false
    @ObservationIgnored private var credentialActivation: Int?
    @ObservationIgnored private var credentialSalt = UUID().uuidString
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var collector: PCMClipCollector?
    @ObservationIgnored private var engineObserver: NSObjectProtocol?
    @ObservationIgnored private var capturing = false

    func configure(app: AppModel) {
        self.app = app
        publishCredentials()
        app.addSessionObserver(fireImmediately: false) { [weak self] _ in
            guard let self else { return }
            if self.credentialActivation != self.app?.accountActivation { self.stopListening() }
            self.publishCredentials()
        }
    }

    // MARK: - Entry points

    func startListening() {
        guard run == nil else { return }
        _ = begin(liveActivity: false, allowDeferral: false)
    }

    /// For Control Center. false means iOS refused to start from the background and the caller should foreground the app.
    func recognizeInBackground() async -> Bool {
        let active = run ?? begin(liveActivity: true, allowDeferral: true)
        return await active.value
    }

    func recognizeInForeground() async {
        let active = run ?? begin(liveActivity: true, allowDeferral: false)
        _ = await active.value
    }

    private func begin(liveActivity: Bool, allowDeferral: Bool) -> Task<Bool, Never> {
        let token = UUID()
        runToken = token
        runUsesActivity = liveActivity
        let task = Task { await perform(token: token, liveActivity: liveActivity, allowDeferral: allowDeferral) }
        run = task
        return task
    }

    func stopListening() {
        guard let active = run else { return }
        active.cancel()
        run = nil
        runToken = UUID()
        stopCapture()
        state = .idle
        if runUsesActivity {
            let manager = RecognitionActivityManager.shared
            let revision = manager.revision
            Task {
                guard revision == manager.revision else { return }
                await manager.endActivity()
            }
        }
    }

    /// Picks up a match the broadcast extension found while the app was away. true when there's one to show.
    func consumeBroadcastResult() -> Bool {
        guard let id = BroadcastResultMailbox.take() else { return false }
        let store = RecognizedTracksStore.shared
        store.reload()
        guard let track = store.tracks.first(where: { $0.id == id }) else { return false }
        // The sheet's mic run is usually still going; left alone, its outcome would overwrite this match.
        stopListening()
        runToken = UUID()
        currentTrack = track
        state = .matched(track)
        return true
    }

    // MARK: - Recognition

    private func perform(token: UUID, liveActivity: Bool, allowDeferral: Bool) async -> Bool {
        guard token == runToken, !Task.isCancelled else { return true }
        state = .listening
        currentTrack = nil
        Log.app.info("Recognition starting (liveActivity=\(liveActivity), allowDeferral=\(allowDeferral))")

        publishCredentials()
        guard let credentials = makeCredentials() else {
            return conclude(.failed("Sign in to your server to identify songs."), liveActivity: false)
        }

        switch AVAudioApplication.shared.recordPermission {
        case .granted:
            break
        case .undetermined where allowDeferral:
            return defer_()
        default:
            let granted = await AVAudioApplication.requestRecordPermission()
            guard token == runToken, !Task.isCancelled else { return true }
            guard granted else {
                return conclude(.failed("Allow microphone access for Knight Music in Settings to identify songs."), liveActivity: false)
            }
        }
        if Task.isCancelled { return true }

        if liveActivity, !RecognitionActivityManager.shared.startListening() {
            if allowDeferral { return defer_() }
        }

        let collector = PCMClipCollector()
        do {
            try startCapture(into: collector)
        } catch {
            Log.app.error("Recognition capture failed: \(error.localizedDescription)")
            stopCapture()
            if allowDeferral {
                await RecognitionActivityManager.shared.endActivity()
                guard token == runToken, !Task.isCancelled else { return true }
                return defer_()
            }
            return conclude(.failed(error.localizedDescription), liveActivity: liveActivity)
        }

        let outcome = await RecognitionLoop.run(collector: collector, credentials: credentials)
        guard token == runToken, !Task.isCancelled else { return true }
        stopCapture()
        return conclude(outcome, liveActivity: liveActivity)
    }

    private func defer_() -> Bool {
        run = nil
        state = .idle
        return false
    }

    private func conclude(_ outcome: RecognitionOutcome, liveActivity: Bool) -> Bool {
        run = nil
        let token = runToken
        switch outcome {
        case .matched(let track):
            currentTrack = track
            state = .matched(track)
            RecognizedTracksStore.shared.add(track)
            Haptics.impact(.medium)
            if liveActivity {
                Task {
                    guard token == runToken else { return }
                    let activity = RecognitionActivityManager.shared
                    let revision = activity.revision
                    async let local = self.resolveLocalMatch(title: track.title, artist: track.artist)
                    await activity.updateMatched(
                        title: track.title, artist: track.artist, artworkURL: track.artworkURL, localSongId: nil
                    )
                    let songId = (await local)?.id
                    guard token == runToken, let songId else { return }
                    await activity.updateLocalSongID(songId, revision: revision)
                }
            }
        case .notFound:
            state = .notFound
            if liveActivity { Task { if token == runToken { await RecognitionActivityManager.shared.updateNotFound() } } }
        case .silent:
            let message = "The microphone didn't hear anything. Turn the music up or move closer. For audio playing on this device through headphones, use Listen to This Device."
            state = .error(message)
            if liveActivity { Task { if token == runToken { await RecognitionActivityManager.shared.updateError("Heard nothing") } } }
        case .failed(let message):
            Log.app.warning("Recognition failed: \(message)")
            state = .error(message)
            if liveActivity { Task { if token == runToken { await RecognitionActivityManager.shared.updateError(message) } } }
        case .cancelled:
            state = .idle
        }
        return true
    }

    // MARK: - Audio

    private struct CaptureError: LocalizedError {
        var step: String
        var underlying: NSError

        var errorDescription: String? {
            switch AVAudioSession.ErrorCode(rawValue: underlying.code) {
            case .cannotInterruptOthers, .cannotStartRecording:
                "iOS wouldn't let the microphone start from the background (\(step)). Open Knight Music and try again."
            case .insufficientPriority:
                "Another app, probably a call, is using the microphone. Try again when it's done."
            default:
                "The microphone couldn't start (\(step), code \(underlying.code))."
            }
        }
    }

    private func startCapture(into collector: PCMClipCollector) throws {
        capturing = true
        app?.player.audioSession.cancelActivation()
        app?.player.audioSession.isCapturing = true
        let session = AVAudioSession.sharedInstance()
        func attempt(_ step: String, _ body: () throws -> Void) throws {
            do { try body() } catch { throw CaptureError(step: step, underlying: error as NSError) }
        }
        // mixWithOthers leaves the other app's audio playing. No .allowBluetooth: that would drop AirPods to call
        // quality and listen through their mic, which can't hear the room.
        try attempt("category") {
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
        }
        try attempt("activate") { try session.setActive(true) }
        if let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }) {
            do { try session.setPreferredInput(mic) } catch {
                Log.app.warning("Recognition couldn’t select the built-in microphone: \(error.localizedDescription)")
            }
        }
        self.collector = collector
        try attempt("engine") { try startEngine() }
    }

    private func startEngine() throws {
        guard let collector else { return }
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(kAudioFormatUnsupportedDataFormatError))
        }
        input.installTap(onBus: 0, bufferSize: 4096, format: format, block: Self.tap(into: collector))
        engine.prepare()
        self.engine = engine
        try engine.start()
        // A route change (headphones plugged, AirPods connecting) stops the engine silently.
        engineObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self, weak engine] _ in
            MainActor.assumeIsolated {
                guard self?.engine === engine else { return }
                self?.restartEngine()
            }
        }
    }

    /// nonisolated so the realtime audio thread never runs a closure that inherited MainActor isolation.
    private nonisolated static func tap(into collector: PCMClipCollector) -> AVAudioNodeTapBlock {
        { buffer, _ in collector.append(buffer) }
    }

    private func restartEngine() {
        guard capturing else { return }
        Log.app.info("Recognition restarting capture after audio route change")
        tearDownEngine()
        do {
            try startEngine()
        } catch {
            Log.app.error("Recognition couldn't restart capture: \(error.localizedDescription)")
            run?.cancel()
            runToken = UUID()
            stopCapture()
            _ = conclude(.failed("Couldn’t restart the microphone. \(error.localizedDescription)"),
                         liveActivity: runUsesActivity)
        }
    }

    private func tearDownEngine() {
        if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
        engineObserver = nil
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
    }

    private func stopCapture() {
        guard capturing else { return }
        capturing = false
        tearDownEngine()
        collector = nil
        let session = AVAudioSession.sharedInstance()
        let player = app?.player
        player?.audioSession.isCapturing = false
        player?.audioSession.cancelActivation()
        guard !DuetMedia.movieHasFocus else { return }
        if let player, player.playbackAllowed {
            if player.isPlaying { player.audioSession.activate() } else { player.resume() }
        } else {
            do {
                if player?.userWantsPlaying != true {
                    try session.setActive(false, options: .notifyOthersOnDeactivation)
                }
                try session.setCategory(.playback, mode: .default)
            } catch {
                Log.app.warning("Recognition couldn't restore the audio session: \(error.localizedDescription)")
                player?.report("Couldn’t restore playback audio after recognition. \(error.localizedDescription)")
            }
        }
    }

    // MARK: - Credentials

    private func makeCredentials() -> RecognitionCredentials? {
        guard let client = app?.client else { return nil }
        if credentialActivation != app?.accountActivation {
            credentialActivation = app?.accountActivation
            credentialSalt = UUID().uuidString
        }
        let salt = credentialSalt
        var addresses = [app?.addressResolver.currentAddress ?? client.baseURL]
        if !addresses.contains(client.baseURL) { addresses.append(client.baseURL) }
        for address in app?.accounts.active?.addresses ?? [] where !addresses.contains(address) {
            addresses.append(address)
        }
        return RecognitionCredentials(
            addresses: addresses,
            username: client.username,
            token: SubsonicClient.md5(client.password + salt),
            salt: salt
        )
    }

    private func publishCredentials() {
        if let credentials = makeCredentials() {
            credentials.save()
        } else {
            RecognitionCredentials.clear()
        }
    }

    // MARK: - Library

    /// Only claims "In Your Library" when the artist agrees too; a title alone matches covers and unrelated songs.
    func resolveLocalMatch(title: String, artist: String) async -> Song? {
        guard let database = app?.library.database else { return nil }
        let wanted = Self.baseTitle(title)
        let lead = Self.leadArtist(artist)
        guard let titlePattern = LibraryQueries.ftsPattern(wanted),
              let artistPattern = LibraryQueries.ftsPattern(lead) else { return nil }
        let pattern = "title : (\(titlePattern)) AND artist : (\(artistPattern))"
        let activation = app?.accountActivation
        do {
            let match = try await database.pool.read { db in
                try Song.fetchAll(db, sql: """
                    SELECT song.* FROM songFts JOIN song ON song.rowid = songFts.rowid
                    WHERE songFts MATCH ? ORDER BY bm25(songFts) LIMIT 50
                    """, arguments: [pattern]).first { song in
                        guard let artist = song.artist else { return false }
                        return YouTubeTrackMatcher.sameTitle(song.title, title)
                            && YouTubeTrackMatcher.similarArtist(artist, lead)
                    }
            }
            guard !Task.isCancelled, activation == app?.accountActivation else { return nil }
            return match
        } catch {
            guard !Task.isCancelled, activation == app?.accountActivation else { return nil }
            Log.app.error("Recognition library lookup failed: \(error.localizedDescription)")
            app?.player.report("Couldn’t check your library for the recognized song.")
            return nil
        }
    }

    /// "Song (feat. X) [Remastered]" -> "Song"
    nonisolated static func baseTitle(_ title: String) -> String {
        let cut = title.firstIndex { $0 == "(" || $0 == "[" } ?? title.endIndex
        let base = title[..<cut].trimmingCharacters(in: .whitespaces)
        return base.isEmpty ? title : base
    }

    /// Shazam lists collaborators in one string: "A & B", "A feat. B".
    nonisolated static func leadArtist(_ artist: String) -> String {
        var lead = artist
        for separator in [" & ", " feat. ", " Feat. ", " ft. ", ", ", " x ", " X "] {
            if let range = lead.range(of: separator) { lead = String(lead[..<range.lowerBound]) }
        }
        return lead.trimmingCharacters(in: .whitespaces)
    }
}
