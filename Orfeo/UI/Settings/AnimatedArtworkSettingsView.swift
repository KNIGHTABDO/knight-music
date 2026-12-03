import SwiftUI

/// Settings → Animated Artwork: the laptop's artwork factory (orfeo-artwork). Shows what it is doing and lets you
/// ask for new art for the album that is playing.
struct AnimatedArtworkSettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(PlayerEngine.self) private var player
    @Environment(UIState.self) private var ui
    @AppStorage(OrfeoArtworkSource.enabledKey) private var generatedEnabled = true

    @State private var status: OrfeoArtworkStatus?
    @State private var statusError: String?
    @State private var album: OrfeoAlbumArtwork?
    @State private var note = ""
    @State private var isSending = false

    private var song: Song? { player.currentRadio == nil ? player.currentSong : nil }

    var body: some View {
        List {
            Section {
                Toggle("Generated Artwork", isOn: $generatedEnabled)
                    .tint(Theme.accent)
            } footer: {
                Text("When an album has no Apple motion art, Orfeo plays a moving cover made by the artwork factory on your laptop.")
            }

            Section("Factory") {
                factoryStatus
            }

            if let song, let albumId = song.albumId {
                Section {
                    LabeledContent(song.album ?? "This Album", value: albumStateText)
                    TextField("Idea (optional), e.g. make it rainy", text: $note)
                    Button("Make New Art for This Album") { Task { await redo(albumId: albumId) } }
                        .disabled(isSending)
                    Button("Check for New Art") { Task { await recheck(albumId: albumId) } }
                } header: {
                    Text("Now Playing")
                } footer: {
                    Text("New art takes a few minutes. It shows the next time this album plays.")
                }
            }
        }
        .navigationTitle("Animated Artwork")
        .refreshable { await load() }
        .task(id: song?.albumId) { await load() }
    }

    @ViewBuilder private var factoryStatus: some View {
        if let status {
            if status.paused {
                LabeledContent("Paused", value: status.pauseReason ?? "")
            } else if let job = status.current.first {
                LabeledContent("Working on", value: job.album ?? job.albumId)
                if let step = job.step { Text(step).foregroundStyle(.secondary) }
            } else {
                LabeledContent("Status", value: "Idle")
            }
            LabeledContent("Finished Albums", value: "\(status.counts["published"] ?? 0)")
            let waiting = (status.counts["new"] ?? 0) + (status.counts["retry_later"] ?? 0)
            if waiting > 0 { LabeledContent("Waiting", value: "\(waiting)") }
        } else if let statusError {
            Text(statusError).foregroundStyle(.secondary)
        } else {
            ProgressView()
        }
    }

    private var albumStateText: String {
        switch album?.state {
        case "published": return "Ready"
        case "queued": return "Waiting"
        case "working": return album?.job?.step ?? "Working"
        case "failed": return "Failed"
        case "apple": return "Apple Motion Art"
        case "none": return "None Yet"
        default: return "…"
        }
    }

    private func load() async {
        do {
            status = try await OrfeoArtworkAPI.status(app.client)
            statusError = nil
        } catch {
            status = nil
            statusError = "Can't reach the artwork factory. Is the laptop on?"
            Log.warning("artwork factory status: \(error.localizedDescription)", .artwork)
        }
        guard let albumId = song?.albumId else { album = nil; return }
        album = try? await OrfeoArtworkAPI.album(app.client, albumId: albumId)
    }

    private func redo(albumId: String) async {
        isSending = true
        defer { isSending = false }
        do {
            let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
            _ = try await OrfeoArtworkAPI.redo(app.client, albumId: albumId, note: trimmed.isEmpty ? nil : trimmed)
            note = ""
            ui.showToast("New art is on the way")
            await load()
        } catch {
            Log.error("artwork redo failed: \(error.localizedDescription)", .artwork)
            ui.showToast(error.localizedDescription)
        }
    }

    private func recheck(albumId: String) async {
        await app.artwork.forget(albumId: albumId)
        ui.showToast("Orfeo will look again when this album plays")
        await load()
    }
}
