import Foundation
import GRDB

/// A song being saved for playback, for the transfers indicator.
struct CacheTransfer: Equatable, Sendable, Identifiable {
    var songId: String
    /// 0…1, nil while queued or before the size is known.
    var fraction: Double?
    /// Needed by AutoMix for the next transition.
    var urgent: Bool
    var id: String { songId }
}

/// Disk cache of streamed songs (Caches/StreamCache/<account id>/). Songs are fetched in parallel with playback at low
/// priority, using the SAME URL/quality the player streams, then LRU-evicted under the size limit.
final class StreamCache: @unchecked Sendable {
    private struct Entry {
        var relativePath: String
        var bytes: Int
        var lastAccess: Date
        var quality: String?
    }

    private struct Job {
        let token = UUID()
        let songId: String
        let url: URL
        let quality: StreamQuality
        let ext: String
        var urgent = false
    }

    private let root: URL
    // Access only under lock, or use the generation-scoped snapshot captured by a disk job.
    private var directory: URL
    private let session: URLSession
    private let lock = NSLock()
    private var index: [String: Entry] = [:]
    private var queued: [Job] = []
    private struct Active {
        let job: Job
        let task: Task<Void, Never>
    }

    private let maintenance = DispatchQueue(label: "com.knightabdo.knightmusic.cache-disk", qos: .utility)
    private var generation: UInt64 = 0
    private var configured = false
    private var active: [String: Active] = [:]
    private var protectedIds: Set<String> = []
    private var limitBytes: Int = 2048 * 1_048_576
    private var database: DatabaseWriter?
    private let maxConcurrent = 3
    private var fractions: [String: Double] = [:]
    private var lastReport: TimeInterval = 0
    /// A streamed startup holds new cache jobs until audio is ready and has had time to buffer.
    private var holdUntil: TimeInterval = 0
    /// Called (on any thread) whenever what is queued/downloading or its progress changes.
    var onActivity: (@Sendable ([CacheTransfer]) -> Void)?
    var onFailure: (@Sendable (String) -> Void)?

    init() {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        root = base.appendingPathComponent("StreamCache", isDirectory: true)
        directory = root
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 30
        session = URLSession(configuration: config)
    }

    func configure(database: DatabaseWriter, accountId: String) -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        resetTransfersLocked()
        generation &+= 1
        directory = root.appendingPathComponent(safeFileComponent(accountId), isDirectory: true)
        index.removeAll()
        self.database = database
        configured = false
        return generation
    }

    func restoreIndex(database: DatabaseWriter, generation: UInt64) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            maintenance.async {
                self.loadIndex(database: database, generation: generation)
                continuation.resume()
            }
        }
    }

    private func loadIndex(database: DatabaseWriter, generation: UInt64) {
        var loaded: [String: Entry] = [:]
        var missing: [String] = []
        do {
            let directory = try lock.withLock {
                guard self.generation == generation else { throw CancellationError() }
                try FileManager.default.createDirectory(at: self.directory, withIntermediateDirectories: true)
                excludeFromBackup(root)
                removeLegacyRootFiles()
                return self.directory
            }
            let rows = try database.read { try CachedSongRecord.fetchAll($0) }
            for row in rows {
                let url = directory.appendingPathComponent(row.relativePath)
                if FileManager.default.fileExists(atPath: url.path) {
                    loaded[row.songId] = Entry(relativePath: row.relativePath, bytes: row.bytes,
                                               lastAccess: row.lastAccess, quality: row.quality)
                } else {
                    missing.append(row.songId)
                }
            }
        } catch is CancellationError {
            return
        } catch {
            PlaybackLog.logger.error("StreamCache load failed: \(error.localizedDescription)")
            lock.lock()
            let current = self.generation == generation
            if current { configured = true }
            lock.unlock()
            if current {
                onFailure?("Couldn’t load saved stream audio.")
                pump()
            }
            return
        }
        let known = Set(loaded.values.map(\.relativePath))
        lock.lock()
        guard self.generation == generation else { lock.unlock(); return }
        let directory = self.directory

        do {
            let files = try FileManager.default.contentsOfDirectory(atPath: directory.path)
            for name in files where !known.contains(name) {
                try FileManager.default.removeItem(at: directory.appendingPathComponent(name))
            }
        } catch {
            PlaybackLog.logger.error("StreamCache cleanup failed: \(error.localizedDescription)")
        }

        index = loaded
        configured = true
        if !missing.isEmpty { dropRows(missing) }
        lock.unlock()
        pump()
    }

    func purge(accountId: String) {
        let folder = root.appendingPathComponent(safeFileComponent(accountId), isDirectory: true)
        maintenance.async {
            self.lock.withLock {
                guard self.directory != folder else { return }
                try? FileManager.default.removeItem(at: folder)
            }
        }
    }

    func sweepOrphanedAccounts(keeping accountIds: Set<String>) {
        let keep = Set(accountIds.map(safeFileComponent))
        maintenance.async {
            let fm = FileManager.default
            guard let names = try? fm.contentsOfDirectory(atPath: self.root.path) else { return }
            for name in names where !keep.contains(name) {
                let folder = self.root.appendingPathComponent(name, isDirectory: true)
                self.lock.withLock {
                    guard self.directory != folder,
                          (try? folder.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true else { return }
                    try? fm.removeItem(at: folder)
                }
            }
        }
    }

    /// Release the old account without deleting its cached tracks.
    func deactivate() {
        lock.lock()
        generation &+= 1
        resetTransfersLocked()
        index.removeAll()
        database = nil
        directory = root
        configured = false
        lock.unlock()
        report(force: true)
    }

    /// Files cached before the cache was split per account sit loose in the root; none of them is indexed anymore.
    private func removeLegacyRootFiles() {
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
        for item in items where (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) != true {
            try? fm.removeItem(at: item)
        }
    }

    // MARK: Lookup

    func cachedFileURL(for songId: String) -> URL? {
        cachedFileURL(for: songId, quality: nil)
    }

    func cachedFileURL(for songId: String, quality: StreamQuality?) -> URL? {
        lock.lock()
        defer { lock.unlock() }
        guard var entry = index[songId], quality == nil || quality?.key == (entry.quality ?? "raw") else { return nil }
        let url = directory.appendingPathComponent(entry.relativePath)
        guard FileManager.default.fileExists(atPath: url.path) else {
            index[songId] = nil
            dropRows([songId])
            return nil
        }
        let previousAccess = entry.lastAccess
        entry.lastAccess = Date()
        index[songId] = entry
        // Eviction reads the in-memory index, so the DB only needs a coarse timestamp (it seeds the next launch).
        guard entry.lastAccess.timeIntervalSince(previousAccess) > 600 else { return url }
        let record = CachedSongRecord(songId: songId, relativePath: entry.relativePath, bytes: entry.bytes,
                                      lastAccess: entry.lastAccess, quality: entry.quality)
        write { try record.save($0) }
        return url
    }

    /// Side-effect free (does not touch LRU order).
    func contains(_ songId: String, quality: StreamQuality? = nil) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let entry = index[songId] else { return false }
        return quality == nil || quality?.key == (entry.quality ?? "raw")
    }

    func quality(for songId: String) -> StreamQuality {
        lock.lock()
        defer { lock.unlock() }
        return StreamQuality(key: index[songId]?.quality)
    }

    func fileSize(for songId: String) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        return index[songId]?.bytes
    }

    var totalBytes: Int {
        lock.lock()
        defer { lock.unlock() }
        return index.values.reduce(0) { $0 + $1.bytes }
    }

    // MARK: Fill

    /// Queue a background download of `url` for `songId`. No-op if cached, queued or in flight.
    func cache(songId: String, url: URL, quality: StreamQuality, fileExtension: String, limitMB: Int) {
        lock.lock()
        guard database != nil else { lock.unlock(); return }
        limitBytes = max(limitMB, 0) * 1_048_576
        enqueue(Job(songId: songId, url: url, quality: quality, ext: fileExtension))
        lock.unlock()
        pump()
    }

    /// Like `cache`, but first in line because AutoMix needs a local incoming track.
    func prioritize(songId: String, url: URL, quality: StreamQuality, fileExtension: String, limitMB: Int) {
        lock.lock()
        guard database != nil else { lock.unlock(); return }
        limitBytes = max(limitMB, 0) * 1_048_576
        enqueue(Job(songId: songId, url: url, quality: quality, ext: fileExtension, urgent: true))
        lock.unlock()
        pump()
    }

    private func enqueue(_ job: Job) {
        let id = job.songId
        if let entry = index[id], (entry.quality ?? "raw") == job.quality.key { return }
        if let running = active[id] {
            if running.job.quality == job.quality, running.job.url == job.url { return }
            cancelLocked(id)
        }
        if !job.urgent, queued.contains(where: { $0.songId == id && $0.quality == job.quality && $0.url == job.url }) { return }
        queued.removeAll { $0.songId == id }
        queued.insert(job, at: job.urgent ? 0 : queued.count)
    }

    private func cancelLocked(_ id: String) {
        active.removeValue(forKey: id)?.task.cancel()
        fractions[id] = nil
        urgentIds.remove(id)
    }

    func cancelTransfer(songId: String) {
        lock.lock()
        queued.removeAll { $0.songId == songId }
        cancelLocked(songId)
        lock.unlock()
        pump()
    }

    /// Keep only these songs in flight/queued, and protect them from eviction.
    func retainOnly(_ songIds: Set<String>) {
        lock.lock()
        protectedIds = songIds
        queued.removeAll { !songIds.contains($0.songId) }
        for id in Array(active.keys) where !songIds.contains(id) { cancelLocked(id) }
        lock.unlock()
        report(force: true)
    }

    func remove(songId: String) {
        lock.lock()
        defer { lock.unlock() }
        if let entry = index.removeValue(forKey: songId) { deleteFiles([entry.relativePath]) }
        dropRows([songId])
    }

    func clear() {
        lock.lock()
        guard database != nil else { lock.unlock(); return }
        generation &+= 1
        resetTransfersLocked()
        if !configured {
            // No transfers can have started. Include files the pending restore has yet to index.
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            deleteFiles((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? [])
            configured = true
        } else {
            deleteFiles(index.values.map(\.relativePath))
        }
        index.removeAll()
        write { _ = try CachedSongRecord.deleteAll($0) }
        lock.unlock()
        report(force: true)
    }

    private func resetTransfersLocked() {
        for id in Array(active.keys) { cancelLocked(id) }
        queued.removeAll()
        protectedIds.removeAll()
        holdUntil = 0
    }

    // MARK: Internals

    /// Current transfers, in-flight first.
    func transfers() -> [CacheTransfer] {
        lock.lock()
        defer { lock.unlock() }
        let running = active.keys.map { id in
            CacheTransfer(songId: id, fraction: fractions[id], urgent: urgentIds.contains(id))
        }.sorted { ($0.urgent ? 0 : 1, $0.songId) < ($1.urgent ? 0 : 1, $1.songId) }
        let waiting = queued.map { CacheTransfer(songId: $0.songId, fraction: nil, urgent: $0.urgent) }
        return running + waiting
    }

    private var urgentIds: Set<String> = []

    private func report(force: Bool = false) {
        let now = ProcessInfo.processInfo.systemUptime
        lock.lock()
        let due = force || now - lastReport > 0.25
        if due { lastReport = now }
        let handler = onActivity
        lock.unlock()
        guard due, let handler else { return }
        handler(transfers())
    }

    fileprivate func progress(_ songId: String, token: UUID, fraction: Double) {
        lock.lock()
        if active[songId]?.job.token == token { fractions[songId] = fraction }
        lock.unlock()
        report()
    }

    /// Keep new cache jobs queued while playback gets its initial buffer.
    func holdBackground() {
        lock.lock()
        holdUntil = .infinity
        lock.unlock()
    }

    /// Resume admitting queued cache jobs.
    func releaseHold() {
        lock.lock()
        let wasHeld = holdUntil > ProcessInfo.processInfo.systemUptime
        holdUntil = 0
        lock.unlock()
        if wasHeld { pump() }
    }

    private func pump() {
        lock.lock()
        let held = ProcessInfo.processInfo.systemUptime < holdUntil
        while configured, !queued.isEmpty, !held,
              active.count < maxConcurrent || (queued[0].urgent && active.count < maxConcurrent + 1) {
            let job = queued.removeFirst()
            let generation = self.generation
            let task = Task.detached(priority: .utility) { [weak self] in
                await self?.run(job, generation: generation)
                return
            }
            active[job.songId] = Active(job: job, task: task)
            if job.urgent { urgentIds.insert(job.songId) }
        }
        lock.unlock()
        report(force: true)
    }

    private func run(_ job: Job, generation: UInt64) async {
        var request = URLRequest(url: job.url)
        request.networkServiceType = job.urgent ? .responsiveData : .background
        do {
            let tmp: URL
            if let videoId = YouTubeResourceLoader.videoId(in: job.url) {
                tmp = try await YouTubeAudioDownloader.download(videoId: videoId) { [weak self] fraction in
                    self?.progress(job.songId, token: job.token, fraction: fraction)
                }
            } else {
                let (file, response) = try await session.download(for: request,
                                                                   delegate: TransferProgress(cache: self, songId: job.songId, token: job.token))
                guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                    throw URLError(.badServerResponse)
                }
                let mime = http.mimeType?.lowercased() ?? ""
                // Subsonic reports errors as HTTP 200 with a JSON/XML body.
                if mime.contains("json") || mime.contains("xml") || mime.hasPrefix("text") {
                    throw URLError(.cannotParseResponse)
                }
                tmp = file
            }
            defer { try? FileManager.default.removeItem(at: tmp) }
            try Task.checkCancellation()
            store(tmp: tmp, job: job, generation: generation)
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            PlaybackLog.logger.error("Stream cache download failed for \(job.songId): \(error.localizedDescription)")
            let current = lock.withLock { self.generation == generation && active[job.songId]?.job.token == job.token }
            if current, !Task.isCancelled { onFailure?("Couldn’t save an upcoming song for playback.") }
        }
        finish(job)
        pump()
    }

    private func finish(_ job: Job) {
        lock.lock()
        if active[job.songId]?.job.token == job.token {
            active[job.songId] = nil
            fractions[job.songId] = nil
            urgentIds.remove(job.songId)
        }
        lock.unlock()
    }

    private func store(tmp: URL, job: Job, generation: UInt64) {
        let name = "\(job.token.uuidString).\(job.ext)"
        let fm = FileManager.default
        do {
            let size = (try fm.attributesOfItem(atPath: tmp.path)[.size] as? NSNumber)?.intValue ?? 0
            guard size > 0 else { throw URLError(.zeroByteResource) }
            lock.lock()
            defer { lock.unlock() }
            guard self.generation == generation, active[job.songId]?.job.token == job.token else { return }
            let dest = directory.appendingPathComponent(name)
            try fm.moveItem(at: tmp, to: dest)
            excludeFromBackup(dest)
            let entry = Entry(relativePath: name, bytes: size, lastAccess: Date(), quality: job.quality.key)
            if let old = index.updateValue(entry, forKey: job.songId) { deleteFiles([old.relativePath]) }
            let record = CachedSongRecord(songId: job.songId, relativePath: name, bytes: size,
                                          lastAccess: entry.lastAccess, quality: entry.quality)
            write { try record.save($0) }
            evictIfNeeded()
        } catch {
            PlaybackLog.logger.error("Stream cache store failed for \(job.songId): \(error.localizedDescription)")
            onFailure?("Couldn’t save an upcoming song for playback.")
        }
    }

    /// Mutate the index and submit disk/DB changes together, with the cache lock held.
    private func evictIfNeeded() {
        var total = index.values.reduce(0) { $0 + $1.bytes }
        guard total > limitBytes else { return }
        let candidates = index.sorted {
            let leftProtected = protectedIds.contains($0.key)
            let rightProtected = protectedIds.contains($1.key)
            return leftProtected == rightProtected ? $0.value.lastAccess < $1.value.lastAccess : !leftProtected
        }
        var victims: [(String, Entry)] = []
        for (id, entry) in candidates where total > limitBytes {
            victims.append((id, entry))
            index[id] = nil
            total -= entry.bytes
        }
        deleteFiles(victims.map { $0.1.relativePath })
        dropRows(victims.map { $0.0 })
    }

    private func deleteFiles(_ paths: [String]) {
        let directory = self.directory
        maintenance.async {
            for path in paths { try? FileManager.default.removeItem(at: directory.appendingPathComponent(path)) }
        }
    }

    private func dropRows(_ ids: [String]) {
        write { _ = try CachedSongRecord.deleteAll($0, keys: ids) }
    }

    private func write(_ work: @escaping @Sendable (Database) throws -> Void) {
        guard let db = database else { return }
        maintenance.async {
            do {
                try db.write(work)
            } catch {
                PlaybackLog.logger.error("StreamCache db write failed: \(error.localizedDescription)")
            }
        }
    }
}

/// Forwards a cache download's progress (the async download API exposes the task here).
private final class TransferProgress: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private weak var cache: StreamCache?
    private let songId: String
    private let token: UUID
    private var observation: NSKeyValueObservation?

    init(cache: StreamCache, songId: String, token: UUID) {
        self.cache = cache
        self.songId = songId
        self.token = token
    }

    func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) {
        observation = task.progress.observe(\.fractionCompleted, options: [.new]) { [weak self] progress, _ in
            guard let self, progress.totalUnitCount > 0 else { return }
            self.cache?.progress(self.songId, token: self.token, fraction: progress.fractionCompleted)
        }
    }
}
