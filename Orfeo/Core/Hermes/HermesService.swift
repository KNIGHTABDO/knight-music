import Foundation
import SwiftUI
import UIKit
import GRDB

/// Main coordination service for Hermes AI chat and song arrival tracking.
@MainActor @Observable
final class HermesService {
    let settings = HermesSettings()
    let store = KnightConversationStore()
    private(set) var client: HermesClient

    weak var app: AppModel?
    weak var library: LibraryRepository?
    weak var artwork: AnimatedArtworkService?
    weak var ui: UIState?

    // Live streaming state
    var activeConversationId: String?
    var isRunning = false
    var currentStreamingText = ""
    var activeToolSteps: [ToolStep] = []

    // Import tracking state
    var importStatus: [String: String] = [:] // messageId -> status text
    var matchedSongs: [String: [Song]] = [:] // messageId -> [Song]

    @ObservationIgnored private var streamingTask: Task<Void, Never>?
    @ObservationIgnored private var currentRunId: String?
    @ObservationIgnored private var backgroundTaskId: UIBackgroundTaskIdentifier = .invalid
    @ObservationIgnored private var isBackgrounded = false
    @ObservationIgnored private var isRecovering = false
    /// Bumped whenever a stream is replaced, so a dead stream that ends late can't touch the live state.
    @ObservationIgnored private var streamGeneration = 0
    @ObservationIgnored private var pendingReconnect = false
    @ObservationIgnored private var notificationTokens: [NSObjectProtocol] = []

    init() {
        self.client = HermesClient(settings: settings)

        notificationTokens.append(NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.handleDidEnterBackground()
            }
        })

        notificationTokens.append(NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.handleWillEnterForeground()
            }
        })

        Task {
            await self.recoverRunningMessages()
        }
    }

    func configure(app: AppModel, library: LibraryRepository, artwork: AnimatedArtworkService) {
        self.app = app
        self.library = library
        self.artwork = artwork
        Task {
            await self.recoverRunningMessages()
        }
    }

    // MARK: - Background Task Management

    private func beginBackgroundTask() {
        endBackgroundTask()
        var bgTaskId: UIBackgroundTaskIdentifier = .invalid
        bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "HermesRun") { [weak self] in
            let toEnd = bgTaskId
            bgTaskId = .invalid
            if toEnd != .invalid {
                UIApplication.shared.endBackgroundTask(toEnd)
            }
            Task { @MainActor [weak self] in
                guard let self = self else { return }
                if self.backgroundTaskId == toEnd {
                    self.backgroundTaskId = .invalid
                }
                self.streamingTask?.cancel()
            }
        }
        self.backgroundTaskId = bgTaskId
    }

    private func endBackgroundTask() {
        guard backgroundTaskId != .invalid else { return }
        let taskId = backgroundTaskId
        backgroundTaskId = .invalid
        UIApplication.shared.endBackgroundTask(taskId)
    }

    // MARK: - Lifecycle Notifications

    private func handleDidEnterBackground() {
        isBackgrounded = true
    }

    private func handleWillEnterForeground() {
        isBackgrounded = false
        Task {
            await self.recoverRunningMessages(reconnecting: true)
        }
    }

    // MARK: - Stop Actions

    func stopStreaming() {
        guard isRunning else { return }
        let runIdToStop = currentRunId
        streamGeneration += 1 // the cancelled stream must not clear the state of a run started right after
        streamingTask?.cancel()
        streamingTask = nil
        endBackgroundTask()

        if let conversationId = activeConversationId,
           var convo = store.conversation(for: conversationId) {
            var finalText = currentStreamingText
            if finalText.isEmpty {
                finalText = "Stopped."
            } else {
                finalText += "\n\n*(Stopped)*"
            }
            let finalSteps = activeToolSteps.map { var s = $0; s.isRunning = false; return s }

            if let runId = runIdToStop,
               let msgIdx = convo.messages.firstIndex(where: { $0.runId == runId }) {
                convo.messages[msgIdx].text = finalText
                convo.messages[msgIdx].toolSteps = finalSteps
                convo.messages[msgIdx].status = "stopped"
                convo.updatedAt = Date()
                store.save(convo)
            } else {
                let assistantMsg = KnightMessage(
                    role: .assistant,
                    text: finalText,
                    toolSteps: finalSteps,
                    addedTracks: [],
                    matchedSongIds: [],
                    date: Date(),
                    runId: runIdToStop,
                    status: "stopped"
                )
                convo.messages.append(assistantMsg)
                convo.updatedAt = Date()
                store.save(convo)
            }
        }

        if let runId = runIdToStop {
            Task { [client] in
                do {
                    try await client.stopRun(runId: runId)
                } catch {
                    Log.app.warning("stopRun failed for \(runId): \(error)")
                }
            }
        }

        isRunning = false
        activeConversationId = nil
        currentStreamingText = ""
        activeToolSteps = []
        currentRunId = nil
    }

    func stop() {
        stopStreaming()
    }

    // MARK: - Sending Messages

    func sendMessage(
        conversationId: String,
        text: String,
        app: AppModel,
        library: LibraryRepository,
        artwork: AnimatedArtworkService,
        ui: UIState
    ) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        self.app = app
        self.library = library
        self.artwork = artwork
        self.ui = ui
        // The first chat is when "tell me when Knight answers" starts to matter.
        Task { await AppNotifications.shared.requestAuthorizationIfNeeded() }

        // Find or create conversation
        var conversation = store.conversation(for: conversationId) ?? KnightConversation(
            id: conversationId,
            title: String(trimmed.prefix(40)),
            updatedAt: Date(),
            messages: []
        )

        if conversation.messages.isEmpty, conversation.title.isEmpty || conversation.title == "New Chat" {
            conversation.title = String(trimmed.prefix(40))
        }

        // Append user message
        let userMessage = KnightMessage(role: .user, text: trimmed, date: Date())
        conversation.messages.append(userMessage)
        conversation.updatedAt = Date()
        store.save(conversation)

        // Reset live streaming state
        activeConversationId = conversationId
        isRunning = true
        currentStreamingText = ""
        activeToolSteps = []

        // A run still streaming (an inline notification reply can arrive mid-run) stays "running" in the store
        // and is settled by recovery; its cancelled stream must not touch the new run's live state.
        streamGeneration += 1
        streamingTask?.cancel()
        streamingTask = Task {
            do {
                self.beginBackgroundTask()
                defer { self.endBackgroundTask() }

                await self.client.update(baseURL: self.settings.baseURL, apiKey: self.settings.apiKey)
                let runResponse = try await self.client.startRun(conversationId: conversationId, input: trimmed)
                let runId = runResponse.runId
                self.currentRunId = runId

                // Persist assistant message immediately with runId and "running" status
                let assistantMessageId = UUID().uuidString
                let assistantMsg = KnightMessage(
                    id: assistantMessageId,
                    role: .assistant,
                    text: "",
                    toolSteps: [],
                    addedTracks: [],
                    matchedSongIds: [],
                    date: Date(),
                    runId: runId,
                    status: "running"
                )

                if var updatedConvo = self.store.conversation(for: conversationId) {
                    updatedConvo.messages.append(assistantMsg)
                    updatedConvo.updatedAt = Date()
                    self.store.save(updatedConvo)
                }

                // Consume events from SSE
                await self.consumeEvents(
                    runId: runId,
                    conversationId: conversationId,
                    messageId: assistantMessageId,
                    app: app,
                    library: library,
                    artwork: artwork,
                    ui: ui
                )
            } catch is CancellationError {
                // Cancelled
            } catch {
                if self.isBackgrounded {
                    Log.api.info("Hermes startRun failed while in background: \(error.localizedDescription)")
                } else {
                    if var updatedConvo = self.store.conversation(for: conversationId) {
                        let errMsg = KnightMessage(
                            role: .assistant,
                            text: "Error: \(error.localizedDescription)",
                            toolSteps: self.activeToolSteps.map { var s = $0; s.isRunning = false; return s },
                            addedTracks: [],
                            matchedSongIds: [],
                            date: Date(),
                            status: "failed"
                        )
                        updatedConvo.messages.append(errMsg)
                        updatedConvo.updatedAt = Date()
                        self.store.save(updatedConvo)
                    }
                    self.notifyReply(conversationId: conversationId, text: error.localizedDescription, failed: true)
                }
                if self.activeConversationId == conversationId {
                    self.isRunning = false
                    self.activeConversationId = nil
                    self.currentStreamingText = ""
                    self.activeToolSteps = []
                    self.currentRunId = nil
                }
            }
        }
    }

    // MARK: - Event Streaming

    private func consumeEvents(
        runId: String,
        conversationId: String,
        messageId: String,
        app: AppModel?,
        library: LibraryRepository?,
        artwork: AnimatedArtworkService?,
        ui: UIState?
    ) async {
        streamGeneration += 1
        let generation = streamGeneration
        self.activeConversationId = conversationId
        self.isRunning = true
        self.currentStreamingText = ""
        self.activeToolSteps = []
        self.currentRunId = runId

        do {
            let stream = await self.client.events(runId: runId)
            var finalFullText: String? = nil
            var serverError: String?

            for try await event in stream {
                try Task.checkCancellation()
                switch event {
                case .textDelta(let delta):
                    self.currentStreamingText += delta
                case .toolStarted(let id, let name, let argumentsJSON):
                    let info = ToolStepLabel.label(for: name, argumentsJSON: argumentsJSON)
                    let step = ToolStep(
                        id: id,
                        name: name,
                        argumentsJSON: argumentsJSON,
                        label: info.label,
                        systemImage: info.systemImage,
                        isRunning: true
                    )
                    if let idx = self.activeToolSteps.firstIndex(where: { $0.id == id }) {
                        self.activeToolSteps[idx] = step
                    } else {
                        self.activeToolSteps.append(step)
                    }
                case .toolFinished(let id):
                    if let index = self.activeToolSteps.firstIndex(where: { $0.id == id }) {
                        self.activeToolSteps[index].isRunning = false
                    }
                case .completed(let fullText):
                    finalFullText = fullText
                case .failed(let error):
                    serverError = error
                    if self.currentStreamingText.isEmpty {
                        self.currentStreamingText = "Error: \(error)"
                    } else {
                        self.currentStreamingText += "\n\n*(Error: \(error))*"
                    }
                }
            }

            // A replaced stream that ends late must not finish the message with partial text.
            guard generation == streamGeneration, !Task.isCancelled else { return }
            if let serverError, finalFullText == nil {
                markFailed(conversationId: conversationId, messageId: messageId,
                           text: self.currentStreamingText, steps: self.activeToolSteps)
                notifyReply(conversationId: conversationId, text: serverError, failed: true)
                clearLiveState()
                return
            }
            let rawText = finalFullText ?? self.currentStreamingText
            await self.handleRunCompleted(
                conversationId: conversationId,
                messageId: messageId,
                rawText: rawText,
                steps: self.activeToolSteps,
                app: app,
                library: library,
                artwork: artwork,
                ui: ui
            )
        } catch is CancellationError {
            // Cancelled
        } catch {
            if generation != streamGeneration || Task.isCancelled {
                return
            } else if self.isBackgrounded {
                Log.api.info("Hermes stream died quietly in background: \(error.localizedDescription)")
            } else {
                let partial = self.currentStreamingText
                markFailed(conversationId: conversationId, messageId: messageId,
                           text: partial.isEmpty ? "Error: \(error.localizedDescription)"
                               : partial + "\n\n*(Error: \(error.localizedDescription))*",
                           steps: self.activeToolSteps)
                notifyReply(conversationId: conversationId, text: error.localizedDescription, failed: true)
            }
        }

        if generation == streamGeneration, self.activeConversationId == conversationId {
            clearLiveState()
        }
    }

    private func markFailed(conversationId: String, messageId: String, text: String, steps: [ToolStep]) {
        guard var convo = store.conversation(for: conversationId),
              let index = convo.messages.firstIndex(where: { $0.id == messageId }) else { return }
        convo.messages[index].text = text
        convo.messages[index].status = "failed"
        convo.messages[index].toolSteps = steps.map { var s = $0; s.isRunning = false; return s }
        convo.updatedAt = Date()
        store.save(convo)
    }

    /// `streamingTask` is kept after a run ends, so liveness comes from the live state, not the task handle.
    private var isStreamLive: Bool { isRunning && streamingTask != nil }

    private func clearLiveState() {
        isRunning = false
        activeConversationId = nil
        currentStreamingText = ""
        activeToolSteps = []
        currentRunId = nil
    }

    /// Inline reply from a notification. The app may have been launched in the background just for this, so the
    /// services fall back to the root model.
    func sendReply(conversationId: String, text: String) {
        guard let app = app ?? AppModel.shared else {
            Log.app.error("Knight reply dropped: the app model isn't ready")
            return
        }
        sendMessage(conversationId: conversationId, text: text, app: app,
                    library: library ?? app.library, artwork: artwork ?? app.artwork, ui: ui ?? UIState())
    }

    /// Tells the user Knight answered (or failed) when they aren't looking at that chat.
    private func notifyReply(conversationId: String, text: String, failed: Bool) {
        let notifications = AppNotifications.shared
        let watching = UIApplication.shared.applicationState == .active
            && notifications.visibleConversationId == conversationId
        guard !watching else { return }
        let chat = store.conversation(for: conversationId)?.title
        let preview = Self.notificationPreview(text)
        notifications.post(
            .knight,
            id: "knight.\(conversationId)",
            title: failed ? "Knight couldn't finish" : "Knight",
            subtitle: chat.flatMap { $0.isEmpty || $0 == "New Chat" ? nil : $0 },
            body: preview.isEmpty ? (failed ? "Something went wrong. Open the chat to try again." : "Replied in your chat.") : preview,
            category: failed ? AppNotifications.Category.failure : AppNotifications.Category.knight,
            info: [AppNotifications.Key.route: "knight:\(conversationId)",
                   AppNotifications.Key.conversationId: conversationId],
            thread: "knight.\(conversationId)",
            relevance: failed ? 0.6 : 0.9)
    }

    /// Plain text for a banner: no markdown markers, links reduced to their titles, one paragraph.
    nonisolated static func notificationPreview(_ markdown: String) -> String {
        var text = markdown
        text = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        text = text.replacingOccurrences(of: #"(?m)^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+"#, with: "", options: .regularExpression)
        text = text.replacingOccurrences(of: #"[*_`~]{1,3}"#, with: "", options: .regularExpression)
        text = text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.count > 220 ? String(text.prefix(219)) + "…" : text
    }

    private func handleRunCompleted(
        conversationId: String,
        messageId: String,
        rawText: String,
        steps: [ToolStep],
        app: AppModel?,
        library: LibraryRepository?,
        artwork: AnimatedArtworkService?,
        ui: UIState?
    ) async {
        let artworkParsed = KnightArtworkParser.parse(rawText)
        let parsed = KnightAddedParser.parse(artworkParsed.cleanedText)
        let finalSteps = steps.map { var s = $0; s.isRunning = false; return s }

        if var updatedConvo = self.store.conversation(for: conversationId),
           let msgIdx = updatedConvo.messages.firstIndex(where: { $0.id == messageId }) {
            updatedConvo.messages[msgIdx].text = parsed.cleanedText
            updatedConvo.messages[msgIdx].toolSteps = finalSteps
            updatedConvo.messages[msgIdx].addedTracks = parsed.addedTracks
            updatedConvo.messages[msgIdx].artworkJobs = artworkParsed.jobs.isEmpty ? nil : artworkParsed.jobs
            updatedConvo.messages[msgIdx].status = "completed"
            updatedConvo.updatedAt = Date()
            self.store.save(updatedConvo)
        }
        notifyReply(conversationId: conversationId, text: parsed.cleanedText, failed: false)

        if self.activeConversationId == conversationId {
            self.isRunning = false
            self.activeConversationId = nil
            self.currentStreamingText = ""
            self.activeToolSteps = []
            self.currentRunId = nil
        }

        if !parsed.addedTracks.isEmpty,
           let app = app ?? self.app,
           let library = library ?? self.library,
           let artwork = artwork ?? self.artwork {
            let uiState = ui ?? self.ui ?? UIState()
            self.runArrivalWatcher(
                conversationId: conversationId,
                messageId: messageId,
                tracks: parsed.addedTracks,
                app: app,
                library: library,
                artwork: artwork,
                ui: uiState
            )
        }
    }

    // MARK: - Recovery of Running Messages

    /// Settles messages still marked "running" (the app was suspended or killed mid-run). With `reconnecting`,
    /// the current stream is assumed dead (it was suspended in the background) and is replaced.
    func recoverRunningMessages(reconnecting: Bool = false) async {
        guard !isRecovering else {
            if reconnecting { pendingReconnect = true }
            return
        }
        isRecovering = true
        var reconnect = reconnecting
        repeat {
            pendingReconnect = false
            await recoverPass(reconnecting: reconnect)
            reconnect = true
        } while pendingReconnect
        isRecovering = false
    }

    private func recoverPass(reconnecting: Bool) async {

        await client.update(baseURL: settings.baseURL, apiKey: settings.apiKey)

        struct RunningTarget {
            let conversationId: String
            let messageId: String
            let runId: String
            let existingSteps: [ToolStep]
            let existingText: String
        }

        var targets: [RunningTarget] = []
        for convo in store.conversations {
            for msg in convo.messages where msg.status == "running" {
                if let runId = msg.runId, !runId.isEmpty {
                    targets.append(RunningTarget(
                        conversationId: convo.id,
                        messageId: msg.id,
                        runId: runId,
                        existingSteps: msg.toolSteps,
                        existingText: msg.text
                    ))
                }
            }
        }

        guard !targets.isEmpty else { return }
        // The run the chat is showing goes first, so it's reattached before any other.
        targets.sort { a, b in a.runId == currentRunId && b.runId != currentRunId }

        for target in targets {
            let isLiveRun = currentRunId == target.runId
            if isLiveRun && isStreamLive {
                guard reconnecting else { continue }
                streamGeneration += 1
                streamingTask?.cancel()
                streamingTask = nil
                endBackgroundTask()
            }

            do {
                let status = try await runStatusRetrying(runId: target.runId)
                if status.isCompleted {
                    let finalText = status.output ?? target.existingText
                    await handleRunCompleted(
                        conversationId: target.conversationId,
                        messageId: target.messageId,
                        rawText: finalText,
                        steps: target.existingSteps,
                        app: self.app,
                        library: self.library,
                        artwork: self.artwork,
                        ui: self.ui
                    )
                } else if status.status == "failed" {
                    if var updatedConvo = store.conversation(for: target.conversationId),
                       let msgIdx = updatedConvo.messages.firstIndex(where: { $0.id == target.messageId }) {
                        updatedConvo.messages[msgIdx].status = "failed"
                        updatedConvo.messages[msgIdx].text = status.output ?? (target.existingText.isEmpty ? "Run failed" : target.existingText)
                        updatedConvo.messages[msgIdx].toolSteps = target.existingSteps.map { var s = $0; s.isRunning = false; return s }
                        store.save(updatedConvo)
                    }
                    notifyReply(conversationId: target.conversationId, text: status.output ?? "", failed: true)
                    if currentRunId == target.runId { clearLiveState() }
                } else {
                    // Never steal the stream of another run that's alive.
                    if isStreamLive && currentRunId != target.runId { continue }
                    // Still running: reconnect to /events (replaying from start)
                    beginBackgroundTask()
                    streamingTask?.cancel()
                    streamingTask = Task {
                        defer { self.endBackgroundTask() }
                        await self.consumeEvents(
                            runId: target.runId,
                            conversationId: target.conversationId,
                            messageId: target.messageId,
                            app: self.app,
                            library: self.library,
                            artwork: self.artwork,
                            ui: self.ui
                        )
                    }
                }
            } catch {
                // Message stays "running"; the chat and imports retry recovery until the server answers.
                Log.api.warning("Hermes: Failed to check run status for \(target.runId): \(error.localizedDescription)")
                if currentRunId == target.runId && !isStreamLive { clearLiveState() }
            }
        }
    }

    /// Right after returning to the foreground the network often needs a moment.
    private func runStatusRetrying(runId: String) async throws -> RunStatusResponse {
        var attempt = 0
        while true {
            do {
                return try await client.runStatus(runId: runId)
            } catch {
                attempt += 1
                guard attempt < 4 else { throw error }
                try await Task.sleep(for: .seconds(Double(attempt)))
            }
        }
    }

    // MARK: - Arrival Watcher & Matched Songs (Untouched)

    func runArrivalWatcher(
        conversationId: String,
        messageId: String,
        tracks: [AddedTrack],
        app: AppModel,
        library: LibraryRepository,
        artwork: AnimatedArtworkService,
        ui: UIState
    ) {
        importStatus[messageId] = "Importing to library…"
        // Managed imports verify the requested version and exclude pre-existing songs before reporting success.
        guard !NavidromeImportCenter.shared.manages(conversationId: conversationId) else { return }
        ArrivalWatcher.shared.watch(
            conversationId: conversationId,
            messageId: messageId,
            tracks: tracks,
            app: app,
            library: library,
            artwork: artwork,
            ui: ui,
            hermes: self
        )
    }

    func appendMatchedSong(conversationId: String, messageId: String, song: Song) {
        if var list = matchedSongs[messageId] {
            if !list.contains(where: { $0.id == song.id }) {
                list.append(song)
                matchedSongs[messageId] = list
            }
        } else {
            matchedSongs[messageId] = [song]
        }

        if var convo = store.conversation(for: conversationId),
           let msgIndex = convo.messages.firstIndex(where: { $0.id == messageId }) {
            if !convo.messages[msgIndex].matchedSongIds.contains(song.id) {
                convo.messages[msgIndex].matchedSongIds.append(song.id)
                convo.updatedAt = Date()
                store.save(convo)
            }
        }
    }

    func loadSongsIfNeeded(for message: KnightMessage, library: LibraryRepository) async {
        guard matchedSongs[message.id] == nil, !message.matchedSongIds.isEmpty else { return }
        let songs = await library.songs(ids: message.matchedSongIds)
        if !songs.isEmpty {
            matchedSongs[message.id] = songs
        }
    }
}
