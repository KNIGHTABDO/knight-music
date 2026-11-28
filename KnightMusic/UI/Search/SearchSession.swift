import Foundation
import Observation

@MainActor @Observable
final class SearchSession {
    struct Query: Hashable {
        let source: SearchView.SearchSource
        let text: String
        let account: Int?
    }

    private struct SearchKey: Hashable {
        let query: Query
        let scope: SearchView.SearchScope
    }

    enum Results {
        case library(SearchResults)
        case youTube(YTSearchResults, notice: String?)
    }

    struct Snapshot {
        let query: Query
        let results: Results
    }

    private struct CacheEntry {
        let key: SearchKey
        let snapshot: Snapshot
        let expires: ContinuousClock.Instant
    }

    private var scopes: [SearchView.SearchSource: SearchView.SearchScope] = [:]
    @ObservationIgnored private var activeSource: SearchView.SearchSource?
    private var displayed: [SearchView.SearchSource: Snapshot] = [:]
    private var failure: (query: Query, message: String)?
    @ObservationIgnored private var cache: [CacheEntry] = []
    @ObservationIgnored private var generation = 0

    func scope(for source: SearchView.SearchSource) -> SearchView.SearchScope {
        scopes[source] ?? .top
    }

    func setScope(_ scope: SearchView.SearchScope, for source: SearchView.SearchSource) {
        scopes[source] = scope
    }

    func sourceChanged(to source: SearchView.SearchSource) {
        guard source != activeSource else { return }
        activeSource = source
        scopes[source] = .top
        failure = nil
    }

    func snapshot(for source: SearchView.SearchSource, account: Int?) -> Snapshot? {
        guard let snapshot = displayed[source], snapshot.query.account == account else { return nil }
        return snapshot
    }

    func clear(_ source: SearchView.SearchSource) {
        generation &+= 1
        displayed[source] = nil
        failure = nil
    }

    func error(for query: Query) -> String? {
        failure?.query == query ? failure?.message : nil
    }

    func search(_ query: Query, library: LibraryRepository) async {
        guard !Task.isCancelled else { return }
        sourceChanged(to: query.source)
        generation &+= 1
        let generation = self.generation
        failure = nil
        guard !query.text.isEmpty else { return }

        let key = SearchKey(query: query, scope: scope(for: query.source))
        let now = ContinuousClock.now
        cache.removeAll { $0.expires <= now }
        // Both providers return every scope in a single result.
        if let index = cache.firstIndex(where: { $0.key == key })
            ?? cache.firstIndex(where: { $0.key.query == query }) {
            let entry = cache.remove(at: index)
            cache.append(CacheEntry(key: key, snapshot: entry.snapshot, expires: entry.expires))
            displayed[query.source] = entry.snapshot
            return
        }

        let results: Results
        do {
            try await Task.sleep(for: .milliseconds(350))
            switch query.source {
            case .library:
                if let database = library.database {
                    let text = query.text
                    results = .library(try await database.pool.read { db in
                        try LibraryQueries.search(db, text: text)
                    })
                } else {
                    results = .library(library.search(query.text).value)
                }
            case .youTube:
                let config = await YouTubeConfigStore.shared.current()
                try Task.checkCancellation()
                let matches = try await YouTubeMusic.shared.search(query.text)
                results = .youTube(matches, notice: config.message)
            }
        } catch {
            guard !Task.isCancelled, generation == self.generation else { return }
            Log.api.warning("Search failed for \\(query.source.rawValue): \\(error.localizedDescription)")
            failure = (query, error.localizedDescription)
            return
        }
        guard !Task.isCancelled, generation == self.generation else { return }
        let snapshot = Snapshot(query: query, results: results)
        displayed[query.source] = snapshot
        cache.append(CacheEntry(key: key, snapshot: snapshot, expires: ContinuousClock.now + .seconds(600)))
        if cache.count > 30 { cache.removeFirst() }
    }
}
