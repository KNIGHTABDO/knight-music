import SwiftUI

private struct YouTubeLibraryMatchesKey: EnvironmentKey {
    static let defaultValue: [String: Song] = [:]
}
extension EnvironmentValues {
    var youTubeLibraryMatches: [String: Song] {
        get { self[YouTubeLibraryMatchesKey.self] }
        set { self[YouTubeLibraryMatchesKey.self] = newValue }
    }
}

struct YouTubeLibraryMatching: ViewModifier {
    let songs: [Song]
    @Environment(LibraryRepository.self) private var library
    @Environment(AppModel.self) private var app
    @State private var matches: [String: Song] = [:]
    @State private var appliedRequest: Request?

    private struct Request: Equatable {
        let songs: [Song]
        let revision: UUID
        let account: Int
    }

    func body(content: Content) -> some View {
        if songs.isEmpty {
            content
        } else {
            let account = app.accountActivation
            let query = library.youTubeLibraryIndex()
            let index = query.value
            let request = Request(songs: songs, revision: index.revision, account: account)
            content
                .environment(\.youTubeLibraryMatches, appliedRequest == request ? matches : [:])
                .task(id: ObjectIdentifier(query)) {
                    await query.runWhileObserved()
                }
                .task(id: request) {
                    let task = Task.detached(priority: .utility) { index.matches(request.songs) }
                    let found = await withTaskCancellationHandler {
                        await task.value
                    } onCancel: {
                        task.cancel()
                    }
                    guard !Task.isCancelled, account == app.accountActivation else { return }
                    let rows = await library.songs(ids: Array(Set(found.values)))
                    guard !Task.isCancelled, account == app.accountActivation else { return }
                    let byID = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
                    matches = found.compactMapValues { byID[$0] }
                    appliedRequest = request
                }
        }
    }
}

struct InLibraryBadge: View {
    var body: some View {
        Label("In Library", systemImage: "checkmark")
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(.secondary)
    }
}
