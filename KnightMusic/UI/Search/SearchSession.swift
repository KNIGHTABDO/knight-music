import Foundation
import Observation

@MainActor @Observable
final class SearchSession {
    struct Query: Hashable {
        let source: SearchView.SearchSource
        let text: String
        let account: Int?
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
        failure = nil
        guard !query.text.isEmpty else { return }
        if let snapshot = displayed[.youTube], case .youTube(var results, let notice) = snapshot.results,
           !results.pending.isEmpty {
            results.pending.removeAll()
            displayed[.youTube] = Snapshot(query: snapshot.query, results: .youTube(results, notice: notice))
        }
        generation &+= 1
        let generation = self.generation

        cache.removeAll { $0.expires <= ContinuousClock.now }
        if let index = cache.firstIndex(where: { $0.snapshot.query == query }) {
            let entry = cache.remove(at: index)
            cache.append(entry)
            displayed[query.source] = entry.snapshot
            if case .youTube(let results, _) = entry.snapshot.results {
                let missing = YTSearchCategory.allCases.filter { !results.completed.contains($0) && results.errors[$0] == nil }
                await fillCategories(missing, query: query, generation: generation)
            }
            return
        }

        do {
            try await Task.sleep(for: .milliseconds(350))
            let results: Results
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
                results = .youTube(try await YouTubeMusic.shared.search(query.text), notice: config.message)
            }
            guard !Task.isCancelled, generation == self.generation else { return }
            store(Snapshot(query: query, results: results))
            if query.source == .youTube {
                await fillCategories(YTSearchCategory.allCases, query: query, generation: generation)
            }
        } catch {
            guard !Task.isCancelled, generation == self.generation else { return }
            Log.api.warning("Search failed for \(query.source.rawValue): \(error.localizedDescription)")
            failure = (query, error.localizedDescription)
        }
    }

    func loadCategory(_ category: YTSearchCategory, query: Query) async {
        let generation = self.generation
        guard let snapshot = displayed[.youTube], snapshot.query == query,
              case .youTube(let results, _) = snapshot.results, !results.pending.contains(category) else { return }
        let token = results.completed.contains(category) ? results.pages[category]?.continuation : nil
        if results.completed.contains(category), token == nil { return }
        update(query, generation: generation) {
            $0.pending.insert(category)
            $0.errors[category] = nil
        }
        defer { update(query, generation: generation) { $0.pending.remove(category) } }
        let page = await Self.fetch(category, text: query.text, token: token)
        guard !Task.isCancelled else { return }
        publish(page, category: category, query: query, token: token, generation: generation)
    }

    private func fillCategories(_ categories: [YTSearchCategory], query: Query, generation: Int) async {
        guard !categories.isEmpty else { return }
        update(query, generation: generation) { $0.pending.formUnion(categories) }
        defer { update(query, generation: generation) { $0.pending.subtract(categories) } }
        await withTaskGroup(of: (YTSearchCategory, Result<YTSearchPage, Error>).self) { group in
            for category in categories {
                group.addTask { (category, await Self.fetch(category, text: query.text)) }
            }
            for await (category, page) in group {
                guard !Task.isCancelled, generation == self.generation else { break }
                publish(page, category: category, query: query, token: nil, generation: generation)
            }
        }
    }

    private nonisolated static func fetch(_ category: YTSearchCategory, text: String,
                                          token: String? = nil) async -> Result<YTSearchPage, Error> {
        do {
            return .success(try await YouTubeMusic.shared.searchCategory(category, query: text, continuation: token))
        } catch {
            return .failure(error)
        }
    }

    private func publish(_ result: Result<YTSearchPage, Error>, category: YTSearchCategory,
                         query: Query, token: String?, generation: Int) {
        update(query, generation: generation) {
            $0.pending.remove(category)
            switch result {
            case .success(let page):
                $0.apply(page, to: category, after: token)
            case .failure(let error):
                Log.api.warning("YouTube search \(category.rawValue) failed: \(error.localizedDescription)")
                $0.errors[category] = error.localizedDescription
            }
        }
    }

    private func update(_ query: Query, generation: Int, changes: (inout YTSearchResults) -> Void) {
        guard generation == self.generation, let snapshot = displayed[.youTube], snapshot.query == query,
              case .youTube(var results, let notice) = snapshot.results else { return }
        changes(&results)
        displayed[.youTube] = Snapshot(query: query, results: .youTube(results, notice: notice))
        results.pending.removeAll()
        storeInCache(Snapshot(query: query, results: .youTube(results, notice: notice)))
    }

    private func store(_ snapshot: Snapshot) {
        displayed[snapshot.query.source] = snapshot
        storeInCache(snapshot)
    }

    private func storeInCache(_ snapshot: Snapshot) {
        cache.removeAll { $0.snapshot.query == snapshot.query }
        cache.append(CacheEntry(snapshot: snapshot, expires: ContinuousClock.now + .seconds(600)))
        if cache.count > 30 { cache.removeFirst() }
    }
}
