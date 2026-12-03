import SwiftUI

/// A live card for an animated cover Knight ordered: progress while the factory works, then the looping
/// preview with Use / Redo. Content, so no glass on the card itself; only the buttons are glass.
struct KnightArtworkCard: View {
    let ref: ArtworkJobRef

    @Environment(AppModel.self) private var app
    @State private var album: ArtworkFactoryClient.AlbumArtwork?
    @State private var trackedJobId: String?
    @State private var errorText: String?
    @State private var busy = false
    @State private var askingRedo = false
    @State private var redoNote = ""

    private static let finished: Set<String> = ["published", "failed", "blocked"]

    private var factory: ArtworkFactoryClient? { app.client.map { ArtworkFactoryClient(client: $0) } }

    /// The variant this card follows: the one Knight (or a Redo here) created, else the album's current job.
    private var job: ArtworkFactoryClient.Job? {
        let id = trackedJobId ?? ref.jobId
        let all = (album?.variants ?? []) + [album?.job].compactMap { $0 }
        return all.first { $0.id == id } ?? album?.job
    }

    private var isPublishedVariant: Bool {
        guard let job else { return false }
        return album?.state == "published" && album?.job?.id == job.id
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            preview
                .frame(width: 96, height: 96)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))

            VStack(alignment: .leading, spacing: 6) {
                Text(ref.album ?? "Animated cover")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                if let artist = ref.artist {
                    Text(artist).font(.caption).foregroundStyle(Theme.secondaryLabel).lineLimit(1)
                }
                statusLine
                if let errorText {
                    Text(errorText).font(.caption2).foregroundStyle(.red).lineLimit(3)
                }
                actions
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(10)
        .frame(maxWidth: 340, alignment: .leading)
        .background(Theme.secondaryBackground, in: RoundedRectangle(cornerRadius: Theme.Radius.large, style: .continuous))
        .task(id: trackedJobId ?? ref.jobId ?? ref.albumId) { await poll() }
        .alert("Redo this cover", isPresented: $askingRedo) {
            TextField("What should change?", text: $redoNote)
            Button("Cancel", role: .cancel) { redoNote = "" }
            Button("Redo") { Task { await redo() } }
                .disabled(redoNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } message: {
            Text("For example: make it rainy, slower, more neon.")
        }
    }

    @ViewBuilder private var preview: some View {
        let files = job?.files ?? (isPublishedVariant ? album?.files : nil)
        ZStack {
            ArtworkView(coverArt: "al-" + ref.albumId, pointSize: 96, cornerRadius: Theme.Radius.card, fillsContainer: true)
            if let square = files?.square, let url = factory?.fileURL(square) {
                AnimatedArtworkView(url: url).id(url)
            }
        }
    }

    @ViewBuilder private var statusLine: some View {
        let state = job?.state ?? ref.state ?? "new"
        if Self.finished.contains(state) || album?.state == "apple" {
            Label(Self.title(for: album?.state == "apple" ? "apple" : state),
                  systemImage: state == "published" || album?.state == "apple" ? "checkmark.circle.fill" : "exclamationmark.triangle")
                .font(.caption)
                .foregroundStyle(state == "published" || album?.state == "apple" ? Color.accentColor : Theme.secondaryLabel)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(job?.step ?? Self.title(for: state))
                    .font(.caption).foregroundStyle(Theme.secondaryLabel).lineLimit(2)
                if let progress = job?.progress, progress > 0 {
                    ProgressView(value: min(max(progress, 0), 1)).tint(.accentColor)
                } else {
                    ProgressView().controlSize(.mini)
                }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        HStack(spacing: 8) {
            if let job, job.files?.square != nil, !isPublishedVariant {
                Button("Use") { Task { await use(job) } }
                    .buttonStyle(.glassProminent)
            }
            if album?.state != "apple" {
                Button("Redo") { askingRedo = true }
                    .buttonStyle(.glass)
            }
        }
        .controlSize(.small)
        .font(.caption.weight(.semibold))
        .disabled(busy || factory == nil)
    }

    private static func title(for state: String) -> String {
        switch state {
        case "new", "queued": "Waiting in line"
        case "concept": "Imagining the scene"
        case "layers": "Making layers"
        case "compositing": "Putting it together"
        case "review": "Checking the result"
        case "published": "Ready, and in use"
        case "retry_later": "Paused, will try again later"
        case "blocked": "Blocked"
        case "failed": "Didn't work"
        case "apple": "Already has Apple motion art"
        default: state.capitalized
        }
    }

    /// Refreshes every 6 s until the followed variant is finished; a finished card stays still.
    private func poll() async {
        while !Task.isCancelled {
            await refresh()
            if let state = job?.state, Self.finished.contains(state) || album?.state == "apple" { return }
            try? await Task.sleep(for: .seconds(6))
        }
    }

    private func refresh() async {
        guard let factory else { errorText = ArtworkFactoryClient.Failure.noServer.localizedDescription; return }
        do {
            album = try await factory.album(ref.albumId)
            errorText = nil
        } catch is CancellationError {
        } catch {
            if (error as? URLError)?.code == .cancelled { return }
            errorText = error.localizedDescription
            Log.artwork.warning("Artwork card for \(ref.albumId) could not refresh: \(error.localizedDescription)")
        }
    }

    private func use(_ job: ArtworkFactoryClient.Job) async {
        guard let factory else { return }
        busy = true
        defer { busy = false }
        do {
            album = try await factory.use(albumId: ref.albumId, jobId: job.id)
            errorText = nil
        } catch {
            errorText = error.localizedDescription
            Log.artwork.error("Using artwork variant \(job.id) failed: \(error.localizedDescription)")
        }
    }

    private func redo() async {
        let note = redoNote.trimmingCharacters(in: .whitespacesAndNewlines)
        redoNote = ""
        guard let factory, !note.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let newJob = try await factory.redo(albumId: ref.albumId, note: note)
            trackedJobId = newJob.id
            errorText = nil
        } catch {
            errorText = error.localizedDescription
            Log.artwork.error("Artwork redo for \(ref.albumId) failed: \(error.localizedDescription)")
        }
    }
}
