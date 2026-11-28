import Foundation

enum YouTubeError: LocalizedError {
    case disabled(String?)
    case unavailable(String)
    case http(Int)
    case invalidResponse
    case unsupportedRangeResponse
    case representationChanged

    var errorDescription: String? {
        switch self {
        case .disabled(let message): message ?? "YouTube Music is turned off for now."
        case .unavailable(let reason): reason
        case .http(let code): "YouTube Music answered with HTTP \(code)."
        case .invalidResponse: "YouTube Music sent something unexpected."
        case .unsupportedRangeResponse: "The YouTube audio server did not honor a byte-range request. Retry playback."
        case .representationChanged: "The YouTube audio changed while recovering. Retry playback."
        }
    }
}

/// A direct audio URL minted by one InnerTube client. Media requests must send the same user agent.
struct YTStream: Sendable {
    var url: URL
    var userAgent: String?
    var contentLength: Int64?
    var client: String
    var expires: Date
    /// YouTube's media servers cap one request; bigger reads are split into ranges of this size.
    var chunkSize: Int64
    var itag: Int? = nil

    func request(range: ClosedRange<Int64>?) -> URLRequest {
        // A cold server cache may need to fill before it can serve a range.
        var request = URLRequest(url: url, timeoutInterval: client == "server" ? 120 : 30)
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if let userAgent { request.setValue(userAgent, forHTTPHeaderField: "User-Agent") }
        if let range { request.setValue("bytes=\(range.lowerBound)-\(range.upperBound)", forHTTPHeaderField: "Range") }
        return request
    }
}

/// The first bytes of a stream, fetched while checking that its URL works. AVPlayer's first reads are answered
/// from memory, so a song starts without another round trip to googlevideo.
struct YTHead: Sendable {
    let url: URL
    let data: Data
    let entityTag: String?
    let total: Int64
}

/// YouTube Music over InnerTube: catalog (WEB_REMIX) and audio streams (player clients from `YouTubeConfig`).
/// A visitor session (cookies + visitorData, like a fresh browser) keeps the player API from asking to sign in.
actor YouTubeMusic {
    static let shared = YouTubeMusic()

    typealias JSON = [String: Any]

    private let session: URLSession
    private var visitorData: String?
    private var visitorFetched: Date = .distantPast
    private var visitorTask: Task<String?, Never>?
    private var streams: [String: YTStream] = [:]
    private var rejected: [String: [String: Date]] = [:]
    private var verifying: [String: Task<Void, Never>] = [:]
    private struct Resolution {
        let id: UUID
        let task: Task<Void, Never>
        var waiters: [UUID: CheckedContinuation<YTStream, Error>]
    }

    private var resolving: [String: Resolution] = [:]
    private var feedCache: [String: (feed: YTDiscoverFeed, fetchedAt: Date)] = [:]
    private var moodSectionsCache: (sections: [YTMoodGenreSection], fetchedAt: Date)? = nil
    /// Persisted so the first song after a launch asks the client that worked last time instead of walking
    /// the configured order through clients that currently fail.
    private var lastGoodClient: String? {
        didSet {
            if lastGoodClient != oldValue { UserDefaults.standard.set(lastGoodClient, forKey: Self.lastGoodClientKey) }
        }
    }
    private var heads: [String: YTHead] = [:]
    private var headOrder: [String] = []
    private var store: YouTubeConfigStore { .shared }
    private static let lastGoodClientKey = "youtube.lastGoodClient"
    private static let headBytes: Int64 = 64 << 10
    private static let maxHeads = 8

    private init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieAcceptPolicy = .always
        configuration.timeoutIntervalForRequest = 20
        session = URLSession(configuration: configuration)
        lastGoodClient = UserDefaults.standard.string(forKey: Self.lastGoodClientKey)
    }

    /// Start the visitor session before the first YouTube song is played, so that play is one API call.
    func warmUp() async {
        let config = await store.current()
        guard !config.disabled else { return }
        _ = await visitor()
    }

    /// Resolve a song that is about to play (its stream and first bytes). Failures only cost the head start:
    /// playing the song resolves again and reports the error then.
    func prefetch(videoId: String) async {
        do {
            _ = try await stream(videoId: videoId)
            try Task.checkCancellation()
        } catch {
            if !Task.isCancelled {
                Log.playback.info("YouTube \(videoId): prefetch failed: \(error.localizedDescription)")
            }
        }
    }

    /// The prefetched first bytes of `videoId`, if they came from this exact stream URL.
    func head(videoId: String, url: URL) -> YTHead? {
        guard let head = heads[videoId], head.url == url else { return nil }
        return head
    }

    private func storeHead(_ head: YTHead, videoId: String) {
        heads[videoId] = head
        headOrder.removeAll { $0 == videoId }
        headOrder.append(videoId)
        while headOrder.count > Self.maxHeads { heads[headOrder.removeFirst()] = nil }
    }

    // MARK: Catalog

    func search(_ query: String) async throws -> YTSearchResults {
        let params = await store.current().searchParams
        async let songs = searchItems(query, params: params["songs"])
        async let videos = searchItems(query, params: params["videos"])
        async let albums = searchItems(query, params: params["albums"])
        async let artists = searchItems(query, params: params["artists"])
        async let playlists = searchItems(query, params: params["playlists"])
        let all = await [songs, videos, albums, artists, playlists]
        try Task.checkCancellation()
        if all.allSatisfy({ $0 == nil }) {
            // Every filtered search failed: report the first real error.
            _ = try await call("search", ["query": query])
        }
        var results = YTSearchResults()
        results.songs = (all[0] ?? []).compactMap { if case .song(var s) = $0 { s.isVideo = false; return s } else { return nil } }
        results.videos = (all[1] ?? []).compactMap { if case .song(var s) = $0 { s.isVideo = true; return s } else { return nil } }
        results.albums = (all[2] ?? []).compactMap { if case .album(let a) = $0 { return a } else { return nil } }
        results.artists = (all[3] ?? []).compactMap { if case .artist(let a) = $0 { return a } else { return nil } }
        results.playlists = (all[4] ?? []).compactMap { if case .playlist(let p) = $0 { return p } else { return nil } }
        return results
    }

    /// Songs only, for lookups that don't need the other four searches `search` runs.
    func searchSongs(_ query: String) async throws -> [YTSong] {
        let params = await store.current().searchParams
        guard let items = await searchItems(query, params: params["songs"]) else {
            // The filtered search failed: report the real error.
            _ = try await call("search", ["query": query])
            return []
        }
        return items.compactMap { if case .song(var s) = $0 { s.isVideo = false; return s } else { return nil } }
    }

    private func searchItems(_ query: String, params: String?) async -> [YTItem]? {
        var body: JSON = ["query": query]
        if let params { body["params"] = params }
        do {
            return YouTubeParser.search(try await call("search", body))
        } catch {
            if !Task.isCancelled {
                Log.api.warning("YouTube search (\(params ?? "all")) failed: \(error.localizedDescription)")
            }
            return nil
        }
    }

    func suggestions(_ query: String) async throws -> [String] {
        YouTubeParser.suggestions(try await call("music/get_search_suggestions", ["input": query]))
    }

    func album(_ browseId: String) async throws -> YTAlbumPage {
        guard let page = YouTubeParser.album(try await browse(browseId), browseId: browseId) else {
            throw YouTubeError.invalidResponse
        }
        return page
    }

    func artist(_ browseId: String) async throws -> YTArtistPage {
        guard var page = YouTubeParser.artist(try await browse(browseId), browseId: browseId) else {
            throw YouTubeError.invalidResponse
        }
        // Artist pages list plays instead of lengths; the "Top songs" playlist behind the header has them.
        if page.topSongs.contains(where: { $0.duration == nil }), let more = page.topSongsMore,
           let full = try? await songs(more) {
            let lengths = Dictionary(full.compactMap { s in s.duration.map { (s.videoId, $0) } }, uniquingKeysWith: { a, _ in a })
            for i in page.topSongs.indices where page.topSongs[i].duration == nil {
                page.topSongs[i].duration = lengths[page.topSongs[i].videoId]
            }
        }
        return page
    }

    func playlist(_ browseId: String) async throws -> YTPlaylistPage {
        let id = browseId.hasPrefix("VL") || browseId.hasPrefix("MPRE") || browseId.hasPrefix("FE") ? browseId : "VL" + browseId
        guard var page = YouTubeParser.playlist(try await browse(id), browseId: browseId) else {
            throw YouTubeError.invalidResponse
        }
        // Long playlists come in pages of 100; read up to 1,000 songs.
        var rounds = 0
        while let token = page.continuation, rounds < 9 {
            rounds += 1
            let next = YouTubeParser.continuationSongs(try await call("browse", ["continuation": token]))
            page.songs += next.songs
            page.continuation = next.songs.isEmpty ? nil : next.continuation
        }
        return page
    }

    func grid(_ target: YTBrowseTarget) async throws -> YTBrowseGrid {
        YouTubeParser.grid(try await browse(target.browseId, params: target.params))
    }

    /// Songs behind a "Top songs ›" link (a playlist).
    func songs(_ target: YTBrowseTarget) async throws -> [YTSong] {
        let root = try await browse(target.browseId, params: target.params)
        return YouTubeParser.items(in: root).compactMap { if case .song(let s) = $0 { return s } else { return nil } }
    }

    /// YouTube Music's endless radio for a song (the seed first).
    func radio(videoId: String) async throws -> [YTSong] {
        let root = try await call("next", ["videoId": videoId, "playlistId": "RDAMVM" + videoId, "isAudioOnly": true,
                                           "enablePersistentPlaylistPanel": true, "tunerSettingValue": "AUTOMIX_SETTING_NORMAL"])
        return YouTubeParser.radio(root)
    }

    /// Plain lyrics from YouTube Music's Lyrics tab (unsynced).
    func lyrics(videoId: String) async throws -> String? {
        let next = try await call("next", ["videoId": videoId, "isAudioOnly": true])
        guard let id = YouTubeParser.lyricsBrowseId(next) else { return nil }
        return YouTubeParser.lyricsText(try await browse(id))
    }

    // MARK: Discovery & Browse (BitChord-aligned)

    private static let cacheTTL: TimeInterval = 600

    func home(params: String? = nil, forceRefresh: Bool = false) async throws -> YTDiscoverFeed {
        let key = "home:\(params ?? "")"
        if !forceRefresh, let cached = feedCache[key], Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.feed
        }
        let root = try await browse("FEmusic_home", params: params)
        let feed = YouTubeParser.discoverFeed(root)
        feedCache[key] = (feed, Date())
        return feed
    }

    func continueHome(token: String) async throws -> (shelves: [YTShelf], continuation: String?) {
        let root = try await call("browse", ["continuation": token])
        return YouTubeParser.discoverContinuation(root)
    }

    func explore(forceRefresh: Bool = false) async throws -> YTDiscoverFeed {
        let key = "explore"
        if !forceRefresh, let cached = feedCache[key], Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.feed
        }
        let root = try await browse("FEmusic_explore")
        let feed = YouTubeParser.discoverFeed(root)
        feedCache[key] = (feed, Date())
        return feed
    }

    func newReleases(forceRefresh: Bool = false) async throws -> YTDiscoverFeed {
        let key = "new_releases"
        if !forceRefresh, let cached = feedCache[key], Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.feed
        }
        let root = try await browse("FEmusic_new_releases")
        let feed = YouTubeParser.discoverFeed(root)
        feedCache[key] = (feed, Date())
        return feed
    }

    func charts(forceRefresh: Bool = false) async throws -> YTDiscoverFeed {
        let key = "charts"
        if !forceRefresh, let cached = feedCache[key], Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.feed
        }
        let root = try await browse("FEmusic_charts")
        let feed = YouTubeParser.discoverFeed(root)
        feedCache[key] = (feed, Date())
        return feed
    }

    func moodsAndGenres(forceRefresh: Bool = false) async throws -> [YTMoodGenreSection] {
        if !forceRefresh, let cached = moodSectionsCache, Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.sections
        }
        let root = try await browse("FEmusic_moods_and_genres")
        let sections = YouTubeParser.moodAndGenres(root)
        moodSectionsCache = (sections, Date())
        return sections
    }

    func category(_ target: YTBrowseTarget, forceRefresh: Bool = false) async throws -> YTDiscoverFeed {
        let key = "cat:\(target.browseId):\(target.params ?? "")"
        if !forceRefresh, let cached = feedCache[key], Date().timeIntervalSince(cached.fetchedAt) < Self.cacheTTL {
            return cached.feed
        }
        let root = try await browse(target.browseId, params: target.params)
        let feed = YouTubeParser.discoverFeed(root)
        feedCache[key] = (feed, Date())
        return feed
    }

    private func browse(_ browseId: String, params: String? = nil) async throws -> JSON {
        var body: JSON = ["browseId": browseId]
        if let params { body["params"] = params }
        return try await call("browse", body)
    }

    private func call(_ endpoint: String, _ body: JSON) async throws -> JSON {
        let config = await store.current()
        if config.disabled { throw YouTubeError.disabled(config.message) }
        let client = config.music
        let visitor = await visitor()
        var payload = body
        payload["context"] = client.context(visitorData: visitor)
        do {
            return try await post(endpoint, payload, client: client, visitor: visitor)
        } catch YouTubeError.http(let code) where code == 400 || code == 403 {
            // Usually an outdated client version: pick up a fix and try once more.
            guard await store.refreshAfterFailure() else { throw YouTubeError.http(code) }
            let fresh = await store.config.music
            payload["context"] = fresh.context(visitorData: visitor)
            return try await post(endpoint, payload, client: fresh, visitor: visitor)
        }
    }

    private func post(_ endpoint: String, _ payload: JSON, client: YouTubeClientProfile, visitor: String?,
                      timeout: TimeInterval = 20) async throws -> JSON {
        guard let url = URL(string: "https://\(client.host)/youtubei/v1/\(endpoint)?prettyPrint=false") else {
            throw YouTubeError.invalidResponse
        }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(client.userAgent.isEmpty ? YouTubeConfig.webUserAgent : client.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue(String(client.id), forHTTPHeaderField: "X-YouTube-Client-Name")
        request.setValue(client.version, forHTTPHeaderField: "X-YouTube-Client-Version")
        let origin = client.host == "music.youtube.com" ? "https://music.youtube.com" : "https://www.youtube.com"
        request.setValue(origin, forHTTPHeaderField: "Origin")
        request.setValue(origin + "/", forHTTPHeaderField: "Referer")
        if let visitor { request.setValue(visitor, forHTTPHeaderField: "X-Goog-Visitor-Id") }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw YouTubeError.http(status) }
        guard let json = try JSONSerialization.jsonObject(with: data) as? JSON else { throw YouTubeError.invalidResponse }
        return json
    }

    // MARK: Visitor session

    private func visitor(forceNew: Bool = false) async -> String? {
        if !forceNew, let visitorData, Date().timeIntervalSince(visitorFetched) < 6 * 3600 { return visitorData }
        if let visitorTask { return await visitorTask.value }
        let session = session
        let task = Task<String?, Never> { await Self.fetchVisitor(session: session) }
        visitorTask = task
        let value = await task.value
        visitorTask = nil
        if let value {
            visitorData = value
            visitorFetched = Date()
        }
        return value ?? visitorData
    }

    private static func fetchVisitor(session: URLSession) async -> String? {
        for page in ["https://www.youtube.com/sw.js_data", "https://www.youtube.com/embed/jNQXAC9IVRw"] {
            guard let url = URL(string: page) else { continue }
            var request = URLRequest(url: url, timeoutInterval: 15)
            request.setValue(YouTubeConfig.webUserAgent, forHTTPHeaderField: "User-Agent")
            request.setValue("PREF=hl=en&tz=UTC; SOCS=CAI", forHTTPHeaderField: "Cookie")
            do {
                let (data, _) = try await session.data(for: request)
                guard let text = String(data: data, encoding: .utf8) else { continue }
                if let match = firstMatch(#""(?:VISITOR_DATA|visitorData)":"([^"]+)""#, in: text) { return match }
                // sw.js_data is ")]}'" + a nested JSON array; the visitor id is its first "Cg…" string.
                if let match = firstMatch(#""(Cg[A-Za-z0-9_%-]{20,}={0,2})""#, in: text) { return match }
            } catch {
                Log.api.warning("YouTube visitor session from \(url.path) failed: \(error.localizedDescription)")
            }
        }
        return nil
    }

    private static func firstMatch(_ pattern: String, in text: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let r = Range(m.range(at: 1), in: text) else { return nil }
        return String(text[r])
    }

    // MARK: Streams

    /// The first direct AAC candidate can start loading while its small verification range is in flight.
    func stream(videoId: String) async throws -> YTStream {
        try Task.checkCancellation()
        if let cached = streams[videoId] {
            if cached.expires > Date().addingTimeInterval(300) { return cached }
            invalidate(videoId: videoId)
        }
        let waiter = UUID()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                if Task.isCancelled {
                    continuation.resume(throwing: CancellationError())
                } else if resolving[videoId] != nil {
                    resolving[videoId]?.waiters[waiter] = continuation
                } else {
                    let id = UUID()
                    let task = Task {
                        let result: Result<YTStream, Error>
                        do { result = .success(try await resolveStream(videoId)) }
                        catch { result = .failure(error) }
                        finishResolution(videoId: videoId, id: id, result: result)
                    }
                    resolving[videoId] = Resolution(id: id, task: task, waiters: [waiter: continuation])
                }
            }
        } onCancel: {
            Task { await self.cancelWaiter(videoId: videoId, waiter: waiter) }
        }
    }

    private func cancelWaiter(videoId: String, waiter: UUID) {
        guard var resolution = resolving[videoId], let continuation = resolution.waiters.removeValue(forKey: waiter) else {
            return
        }
        if resolution.waiters.isEmpty {
            resolving[videoId] = nil
            resolution.task.cancel()
        } else {
            resolving[videoId] = resolution
        }
        continuation.resume(throwing: CancellationError())
    }

    private func finishResolution(videoId: String, id: UUID, result: Result<YTStream, Error>) {
        guard let resolution = resolving[videoId], resolution.id == id else { return }
        resolving[videoId] = nil
        if case .success(let stream) = result, stream.client != "server" {
            trimStreams()
            streams[videoId] = stream
            verifying[videoId]?.cancel()
            verifying[videoId] = Task { await verify(stream, videoId: videoId) }
        }
        for continuation in resolution.waiters.values { continuation.resume(with: result) }
    }

    private func trimStreams() {
        let now = Date()
        let live = streams.filter { $0.value.expires > now }
        let removed = Set(streams.keys).subtracting(
            live.sorted { $0.value.expires > $1.value.expires }.prefix(199).map(\.key))
        for id in removed { invalidate(videoId: id) }
        rejected = rejected.compactMapValues { clients in
            let recent = clients.filter { $0.value > now }
            return recent.isEmpty ? nil : recent
        }
    }

    func invalidate(videoId: String) {
        streams[videoId] = nil
        verifying.removeValue(forKey: videoId)?.cancel()
        heads[videoId] = nil
        headOrder.removeAll { $0 == videoId }
    }

    func reject(videoId: String, stream: YTStream) {
        guard streams[videoId]?.url == stream.url else { return }
        rejected[videoId, default: [:]][stream.client] = Date().addingTimeInterval(30)
        invalidate(videoId: videoId)
    }

    func renew(videoId: String, expired: YTStream, status: Int) async throws -> YTStream {
        if let cached = streams[videoId], cached.url != expired.url { return cached }
        if status == 403 {
            reject(videoId: videoId, stream: expired)
        } else if streams[videoId]?.url == expired.url {
            invalidate(videoId: videoId)
        }
        let replacement = try await stream(videoId: videoId)
        if replacement.url != expired.url { return replacement }
        reject(videoId: videoId, stream: replacement)
        return try await stream(videoId: videoId)
    }

    private func verify(_ stream: YTStream, videoId: String) async {
        do {
            let head = try await YouTubeRangeTransfer.shared.fetch(stream, range: 0...(Self.headBytes - 1), strict: true)
            guard !Task.isCancelled, streams[videoId]?.url == stream.url,
                  stream.contentLength == nil || stream.contentLength == head.total else { return }
            lastGoodClient = stream.client
            storeHead(YTHead(url: stream.url, data: head.data, entityTag: head.entityTag, total: head.total),
                      videoId: videoId)
        } catch let YouTubeError.http(status) where status == 403 {
            if !Task.isCancelled { reject(videoId: videoId, stream: stream) }
        } catch {
            if !Task.isCancelled {
                Log.playback.info("YouTube \(videoId): range verification failed: \(error.localizedDescription)")
            }
        }
        if streams[videoId]?.url == stream.url { verifying[videoId] = nil }
    }

    private func resolveStream(_ videoId: String) async throws -> YTStream {
        let config = await store.current()
        if config.disabled { throw YouTubeError.disabled(config.message) }
        if visitorData == nil || Date().timeIntervalSince(visitorFetched) >= 6 * 3600 {
            Task { _ = await visitor() }
        }
        var reasons: [String] = []
        if let stream = await tryClients(videoId, config: config, reasons: &reasons) { return stream }
        try Task.checkCancellation()
        if let stream = await serverStream(videoId: videoId) {
            Task { _ = await store.refreshAfterFailure() }
            Log.playback.info("YouTube \(videoId): using the AutoMix server (\(reasons.joined(separator: "; ")))")
            return stream
        }
        let refreshed = await store.refreshAfterFailure()
        if reasons.contains(where: { $0.contains("LOGIN_REQUIRED") }) {
            _ = await visitor(forceNew: true)
            if let stream = await tryClients(videoId, config: await store.config, reasons: &reasons) { return stream }
        } else if refreshed, let stream = await tryClients(videoId, config: await store.config, reasons: &reasons) {
            return stream
        }
        throw YouTubeError.unavailable(reasons.last ?? "YouTube Music has no playable audio for this song.")
    }

    func serverStream(videoId: String) async -> YTStream? {
        guard let url = await store.server("yt/audio/\(videoId)") else { return nil }
        return YTStream(url: url, userAgent: nil, contentLength: nil, client: "server",
                        expires: .distantFuture, chunkSize: 2 << 20)
    }

    private enum Candidate: Sendable {
        case stream(YTStream)
        case failed(String)
    }

    private func tryClients(_ videoId: String, config: YouTubeConfig, reasons: inout [String]) async -> YTStream? {
        var order = config.playerOrder
        if let lastGoodClient, let index = order.firstIndex(of: lastGoodClient) {
            order.remove(at: index)
            order.insert(lastGoodClient, at: 0)
        }
        let now = Date()
        let clients = order.compactMap { key -> (String, YouTubeClientProfile)? in
            guard (rejected[videoId]?[key] ?? .distantPast) <= now, let profile = config.client(key) else { return nil }
            return (key, profile)
        }
        let visitor = visitorData
        let preferred = lastGoodClient
        for start in stride(from: 0, to: clients.count, by: 3) {
            if Task.isCancelled { return nil }
            let batch = clients[start ..< min(start + 3, clients.count)]
            let winner = await withTaskGroup(of: Candidate.self) { group -> (YTStream?, [String]) in
                for (key, profile) in batch {
                    group.addTask {
                        do {
                            if let preferred, key != preferred, batch.first?.0 == preferred {
                                try await Task.sleep(for: .milliseconds(80))
                            }
                            return .stream(try await self.timedPlayer(videoId, key: key, client: profile, visitor: visitor))
                        } catch {
                            return .failed("\(key): \(error.localizedDescription)")
                        }
                    }
                }
                var failures: [String] = []
                for await candidate in group {
                    switch candidate {
                    case .stream(let stream):
                        group.cancelAll()
                        return (stream, failures)
                    case .failed(let reason):
                        failures.append(reason)
                    }
                }
                return (nil, failures)
            }
            reasons.append(contentsOf: winner.1)
            if let stream = winner.0 { return stream }
        }
        return nil
    }

    private func timedPlayer(_ videoId: String, key: String, client: YouTubeClientProfile,
                             visitor: String?) async throws -> YTStream {
        try await withThrowingTaskGroup(of: YTStream.self) { group in
            group.addTask { try await self.player(videoId, key: key, client: client, visitor: visitor) }
            group.addTask {
                try await Task.sleep(for: .seconds(6))
                throw URLError(.timedOut)
            }
            defer { group.cancelAll() }
            guard let stream = try await group.next() else { throw CancellationError() }
            return stream
        }
    }

    private func player(_ videoId: String, key: String, client: YouTubeClientProfile, visitor: String?) async throws -> YTStream {
        var payload: JSON = ["videoId": videoId, "contentCheckOk": true, "racyCheckOk": true]
        payload["context"] = client.context(visitorData: visitor)
        let root = try await post("player", payload, client: client, visitor: visitor, timeout: 6)
        let status = YouTubeParser.dig(root, "playabilityStatus", "status") as? String ?? "?"
        guard status == "OK" else {
            let reason = YouTubeParser.dig(root, "playabilityStatus", "reason") as? String ?? status
            throw YouTubeError.unavailable(status == "LOGIN_REQUIRED" ? "\(status): \(reason)" : reason)
        }
        return try pickStream(root, key: key, client: client)
    }

    private func pickStream(_ root: JSON, key: String, client: YouTubeClientProfile) throws -> YTStream {
        let formats = YouTubeParser.dig(root, "streamingData", "adaptiveFormats") as? [JSON] ?? []
        let audio = formats.filter { ($0["mimeType"] as? String)?.hasPrefix("audio/mp4") == true && $0["url"] != nil }
        let ranked = [140, 139].compactMap { itag in audio.first { $0["itag"] as? Int == itag } } + audio
        guard let format = ranked.first, let string = format["url"] as? String,
              let url = URL(string: string), url.scheme == "https" else {
            let hasOpus = formats.contains {
                guard let mime = $0["mimeType"] as? String, mime.hasPrefix("audio/webm"), mime.contains("opus"),
                      let value = $0["url"] as? String else { return false }
                return URL(string: value)?.scheme == "https"
            }
            throw YouTubeError.unavailable(hasOpus ? "direct Opus audio requires server conversion" : "no direct AAC audio")
        }
        let length = (format["contentLength"] as? String).flatMap { Int64($0) }.flatMap { $0 > 0 ? $0 : nil }
        let expire = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
            .first { $0.name == "expire" }?.value.flatMap { TimeInterval($0) }
        let small = key == "android_vr" || key == "tv"
        return YTStream(url: url, userAgent: client.userAgent.isEmpty ? nil : client.userAgent,
                        contentLength: length, client: key,
                        expires: expire.map { Date(timeIntervalSince1970: $0) } ?? Date().addingTimeInterval(5 * 3600),
                        chunkSize: small ? 512 << 10 : 2 << 20, itag: format["itag"] as? Int)
    }
}
