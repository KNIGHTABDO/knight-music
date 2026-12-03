import SwiftUI
import UIKit

/// Transcript and interactive chat interface for a Knight conversation.
struct KnightChatView: View {
    let conversationId: String
    var initialDraft: String? = nil

    @Environment(HermesService.self) private var hermes
    @Environment(AppModel.self) private var app
    @Environment(LibraryRepository.self) private var library
    @Environment(PlayerEngine.self) private var player
    @Environment(AnimatedArtworkService.self) private var artwork
    @Environment(UIState.self) private var ui
    @Environment(\.dismiss) private var dismiss

    @State private var inputText: String = ""
    @State private var dictation = SpeechDictationManager()
    @State private var resumeAfterDictation = false
    @State private var didApplyDraft = false
    @State private var showingRenameAlert = false
    @State private var showingDeleteConfirmation = false
    @State private var renameText: String = ""
    @State private var newChatId = "km-\(UUID().uuidString.lowercased())"

    private var conversation: KnightConversation? {
        hermes.store.conversation(for: conversationId)
    }

    private var isStreamingThisConversation: Bool {
        hermes.isRunning && hermes.activeConversationId == conversationId
    }

    private var hasDetachedRun: Bool {
        !isStreamingThisConversation && conversation?.messages.contains { $0.status == "running" } == true
    }

    private var canSend: Bool {
        !inputText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !hermes.isRunning
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if let messages = conversation?.messages {
                        ForEach(messages) { message in
                            // The live view below stands in for the reply being streamed.
                            if !(isStreamingThisConversation && message.status == "running" && message.text.isEmpty) {
                                messageView(message)
                            }
                        }
                    }

                    // Live active streaming message
                    if isStreamingThisConversation {
                        liveStreamingView
                    }

                    Color.clear
                        .frame(height: 1)
                        .id("bottomID")
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .task(id: hasDetachedRun) {
                // A run that finished while the app was away: keep asking the server until it settles.
                while hasDetachedRun && !Task.isCancelled {
                    await hermes.recoverRunningMessages()
                    try? await Task.sleep(for: .seconds(4))
                }
            }
            .onChange(of: hermes.currentStreamingText) { _, _ in
                withAnimation(.smooth) {
                    proxy.scrollTo("bottomID", anchor: .bottom)
                }
            }
            .onChange(of: hermes.activeToolSteps.count) { _, _ in
                withAnimation(.smooth) {
                    proxy.scrollTo("bottomID", anchor: .bottom)
                }
            }
            .onAppear {
                // Apply an "Ask Knight" draft once, and only to a fresh chat — onAppear fires again on every
                // return to this screen.
                if !didApplyDraft, let draft = initialDraft, !draft.isEmpty, (conversation?.messages.isEmpty ?? true) {
                    inputText = draft
                }
                didApplyDraft = true
                proxy.scrollTo("bottomID", anchor: .bottom)
                AppNotifications.shared.visibleConversationId = conversationId
                AppNotifications.shared.clearKnight(conversationId: conversationId)
            }
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle(conversation?.title ?? "Knight")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        renameText = conversation?.title ?? ""
                        showingRenameAlert = true
                    } label: {
                        Label("Rename Chat…", systemImage: "pencil")
                    }

                    NavigationLink(value: Route.knightChat(id: newChatId)) {
                        Label("New Chat", systemImage: "square.and.pencil")
                    }

                    Divider()

                    Button(role: .destructive) {
                        showingDeleteConfirmation = true
                    } label: {
                        Label("Delete Chat", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                }
            }
        }
        .alert("Rename Chat", isPresented: $showingRenameAlert) {
            TextField("Title", text: $renameText)
            Button("Cancel", role: .cancel) {
                renameText = ""
            }
            Button("Save") {
                let trimmed = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    withAnimation(.smooth) {
                        hermes.store.rename(conversationId: conversationId, title: trimmed)
                    }
                }
                renameText = ""
            }
        }
        .confirmationDialog(
            "Delete Chat",
            isPresented: $showingDeleteConfirmation,
            titleVisibility: .visible
        ) {
            Button("Delete Chat", role: .destructive) {
                if hermes.activeConversationId == conversationId {
                    hermes.stopStreaming()
                }
                withAnimation(.smooth) {
                    hermes.store.delete(conversationId: conversationId)
                }
                dismiss()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Are you sure you want to delete this chat? This action cannot be undone.")
        }
        .safeAreaInset(edge: .bottom) {
            composerBar
        }
        .onDisappear {
            if AppNotifications.shared.visibleConversationId == conversationId {
                AppNotifications.shared.visibleConversationId = nil
            }
            dictation.stop()
            if resumeAfterDictation { player.resume(); resumeAfterDictation = false }
            newChatId = "km-\(UUID().uuidString.lowercased())"
        }
        .onChange(of: dictation.errorMessage) { _, message in
            guard let message else { return }
            ui.showToast(message)
            // A failed start never flips isRecording, so resume the music paused for dictation here.
            if !dictation.isRecording, resumeAfterDictation { player.resume(); resumeAfterDictation = false }
        }
        .onChange(of: dictation.isRecording) { _, recording in
            if !recording, resumeAfterDictation { player.resume(); resumeAfterDictation = false }
        }
    }

    // MARK: - Message Rows

    @ViewBuilder
    private func messageView(_ message: KnightMessage) -> some View {
        switch message.role {
        case .user:
            HStack {
                Spacer(minLength: 40)
                Text(message.text)
                    .font(.system(size: 16))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .contextMenu {
                        Button {
                            UIPasteboard.general.string = message.text
                        } label: {
                            Label("Copy", systemImage: "doc.on.doc")
                        }

                        Button {
                            inputText = message.text
                        } label: {
                            Label("Edit & Resend", systemImage: "pencil")
                        }

                        Divider()

                        Button(role: .destructive) {
                            withAnimation(.smooth) {
                                hermes.store.deleteMessage(conversationId: conversationId, messageId: message.id)
                            }
                        } label: {
                            Label("Delete Message", systemImage: "trash")
                        }
                    }
            }
            .id(message.id)

        case .assistant:
            VStack(alignment: .leading, spacing: 12) {
                if message.status == "running" && message.text.isEmpty {
                    if !isStreamingThisConversation {
                        Label {
                            Text("Knight is still working on this…")
                        } icon: {
                            ProgressView().controlSize(.small)
                        }
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.secondaryLabel)
                    }
                } else {
                markdownText(message.text)
                    .contextMenu {
                        Button {
                            UIPasteboard.general.string = message.text
                        } label: {
                            Label("Copy", systemImage: "doc.on.doc")
                        }

                        Divider()

                        Button(role: .destructive) {
                            withAnimation(.smooth) {
                                hermes.store.deleteMessage(conversationId: conversationId, messageId: message.id)
                            }
                        } label: {
                            Label("Delete Message", systemImage: "trash")
                        }
                    }
                }

                if !message.toolSteps.isEmpty {
                    toolStepsList(message.toolSteps)
                }

                if !message.addedTracks.isEmpty {
                    addedTracksSection(for: message)
                }

                if let jobs = message.artworkJobs, !jobs.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(jobs) { KnightArtworkCard(ref: $0) }
                    }
                }

                if message.status == "failed", retryText(for: message) != nil {
                    Button {
                        retry(message)
                    } label: {
                        Label("Try Again", systemImage: "arrow.clockwise")
                            .font(.system(size: 14, weight: .semibold))
                    }
                    .buttonStyle(.glass)
                    .disabled(hermes.isRunning)
                }
            }
            .id(message.id)
            .task {
                await hermes.loadSongsIfNeeded(for: message, library: library)
            }
        }
    }

    private var liveStreamingView: some View {
        VStack(alignment: .leading, spacing: 12) {
            if hermes.currentStreamingText.isEmpty && hermes.activeToolSteps.isEmpty {
                // Typing shimmer before first token
                HStack(spacing: 5) {
                    Circle().frame(width: 8, height: 8)
                    Circle().frame(width: 8, height: 8)
                    Circle().frame(width: 8, height: 8)
                }
                .foregroundStyle(Theme.secondaryLabel)
                .shimmering()
                .padding(.vertical, 8)
            } else {
                // The knight-added / knight-artwork blocks become cards at the end; don't flash their JSON.
                let visible = hermes.currentStreamingText.components(separatedBy: "```knight-").first ?? ""
                if !visible.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    markdownText(visible)
                }

                if !hermes.activeToolSteps.isEmpty {
                    toolStepsList(hermes.activeToolSteps)
                }
            }
        }
    }

    private func markdownText(_ text: String) -> some View {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        if let attr = try? AttributedString(markdown: text, options: options) {
            return Text(attr)
                .font(.system(size: 17))
                .foregroundStyle(Theme.label)
        } else {
            return Text(text)
                .font(.system(size: 17))
                .foregroundStyle(Theme.label)
        }
    }

    // MARK: - Tool Steps

    private func toolStepsList(_ steps: [ToolStep]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(steps) { step in
                HStack(spacing: 8) {
                    if step.isRunning {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(Theme.secondaryLabel)
                    } else {
                        Image(systemName: "checkmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Color.green)
                    }

                    Image(systemName: step.systemImage)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondaryLabel)

                    Text(step.label)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.secondaryLabel)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color(uiColor: .systemGray6).opacity(0.5), in: Capsule())
                .animation(.smooth, value: step.isRunning)
            }
        }
    }

    // MARK: - Added Tracks

    private func addedTracksSection(for message: KnightMessage) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let status = hermes.importStatus[message.id], status != "Not found yet" {
                HStack(spacing: 6) {
                    if status.contains("Still") {
                        Image(systemName: "clock.arrow.circlepath")
                            .font(.caption)
                            .foregroundStyle(Theme.secondaryLabel)
                    } else {
                        ProgressView()
                            .controlSize(.mini)
                    }
                    Text(status)
                        .font(.caption)
                        .foregroundStyle(Theme.secondaryLabel)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color(uiColor: .systemGray6).opacity(0.5), in: Capsule())
            }

            let songs = hermes.matchedSongs[message.id] ?? []
            let remainingTracks = message.addedTracks.filter { track in
                !songs.contains { song in ArrivalWatcher.matches(track: track, song: song) }
            }

            if !songs.isEmpty || !remainingTracks.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        ForEach(songs) { song in
                            trackCard(song: song)
                        }
                        ForEach(remainingTracks) { track in
                            addedTrackPlaceholderCard(track: track, message: message)
                        }
                    }
                }
            }
        }
    }

    private func trackCard(song: Song) -> some View {
        HStack(spacing: 12) {
            ArtworkView(coverArt: song.coverArt, pointSize: 64)

            VStack(alignment: .leading, spacing: 4) {
                Text(song.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.label)
                    .lineLimit(1)

                Text(song.artist ?? "")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondaryLabel)
                    .lineLimit(1)

                HStack(spacing: 8) {
                    Button {
                        player.play([song], startAt: 0, shuffle: false)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "play.fill")
                                .font(.system(size: 10))
                            Text("Play")
                                .font(.system(size: 12, weight: .medium))
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.glassProminent)

                    Button {
                        player.enqueue([song], next: true)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "text.line.first.and.arrowtriangle.forward")
                                .font(.system(size: 10))
                            Text("Play Next")
                                .font(.system(size: 12, weight: .medium))
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.glass)
                }
            }
        }
        .padding(10)
        .background(Color(uiColor: .systemGray6).opacity(0.4), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func addedTrackPlaceholderCard(track: AddedTrack, message: KnightMessage) -> some View {
        HStack(spacing: 12) {
            ArtworkView(coverArt: nil, pointSize: 64)

            VStack(alignment: .leading, spacing: 4) {
                Text(track.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.label)
                    .lineLimit(1)

                Text(track.artist)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondaryLabel)
                    .lineLimit(1)

                if hermes.importStatus[message.id] == "Not found yet" {
                    HStack(spacing: 8) {
                        Text("Not found yet")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.secondaryLabel)

                        Button {
                            Haptics.impact(.light)
                            hermes.runArrivalWatcher(
                                conversationId: conversationId,
                                messageId: message.id,
                                tracks: message.addedTracks,
                                app: app,
                                library: library,
                                artwork: artwork,
                                ui: ui
                            )
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "arrow.clockwise")
                                    .font(.system(size: 10, weight: .semibold))
                                Text("Check again")
                                    .font(.system(size: 12, weight: .medium))
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                        }
                        .buttonStyle(.glass)
                    }
                } else {
                    HStack(spacing: 6) {
                        ProgressView()
                            .controlSize(.mini)
                        Text("Importing…")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.secondaryLabel)
                    }
                }
            }
        }
        .padding(10)
        .background(Color(uiColor: .systemGray6).opacity(0.4), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    // MARK: - Composer Bar

    private var composerBar: some View {
        HStack(spacing: 8) {
            Button {
                if dictation.isRecording {
                    dictation.stop()
                    if resumeAfterDictation { player.resume(); resumeAfterDictation = false }
                } else {
                    // Pause music while dictating so the recognizer hears the user, resume afterwards.
                    if player.isPlaying { player.pause(); resumeAfterDictation = true }
                    Haptics.impact(.light)
                    dictation.start { recognized in
                        inputText = recognized
                    }
                }
            } label: {
                Image(systemName: dictation.isRecording ? "mic.fill" : "mic")
                    .font(.system(size: 18))
                    .foregroundStyle(dictation.isRecording ? Theme.accent : Theme.secondaryLabel)
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(dictation.isRecording ? "Stop Dictation" : "Dictate")

            TextField(isBusyElsewhere ? "Knight is answering another chat…" : "Ask Knight…",
                      text: $inputText, axis: .vertical)
                .lineLimit(1...5)
                .font(.system(size: 16))
                .foregroundStyle(Theme.label)

            if isStreamingThisConversation {
                Button {
                    hermes.stopStreaming()
                } label: {
                    Image(systemName: "stop.circle.fill")
                        .font(.system(size: 30))
                        .foregroundStyle(Theme.accent)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Stop Knight")
            } else {
                Button {
                    sendMessage()
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 30))
                        .foregroundStyle(canSend ? Theme.accent : Theme.tertiaryLabel)
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .glassEffect(.regular.interactive(), in: .capsule)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private var isBusyElsewhere: Bool { hermes.isRunning && !isStreamingThisConversation }

    /// The question a failed reply answered: the closest user message before it.
    private func retryText(for message: KnightMessage) -> String? {
        guard let messages = conversation?.messages,
              let index = messages.firstIndex(where: { $0.id == message.id }) else { return nil }
        return messages[..<index].last(where: { $0.role == .user })?.text
    }

    /// Drops the failed exchange and asks again, so the transcript doesn't keep the error and a duplicate question.
    private func retry(_ message: KnightMessage) {
        guard !hermes.isRunning, let text = retryText(for: message),
              let messages = conversation?.messages,
              let index = messages.firstIndex(where: { $0.id == message.id }),
              let question = messages[..<index].last(where: { $0.role == .user }) else { return }
        Haptics.impact(.light)
        hermes.store.deleteMessage(conversationId: conversationId, messageId: message.id)
        hermes.store.deleteMessage(conversationId: conversationId, messageId: question.id)
        hermes.sendMessage(conversationId: conversationId, text: text, app: app,
                           library: library, artwork: artwork, ui: ui)
    }

    private func sendMessage() {
        let text = inputText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        inputText = ""
        dictation.stop()

        hermes.sendMessage(
            conversationId: conversationId,
            text: text,
            app: app,
            library: library,
            artwork: artwork,
            ui: ui
        )
    }
}
