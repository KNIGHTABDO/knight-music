import Foundation

struct QueueSignature: Equatable, Sendable {
    let count: Int
    let orderHash: Int
    let originalOrderHash: Int
    let repeatMode: RepeatMode
    let shuffle: Bool

    static func make(order: [QueueEntry], originalOrder: [QueueEntry], repeatMode: RepeatMode,
                     shuffle: Bool) -> QueueSignature {
        guard !order.isEmpty else { return .empty }
        var orderHasher = Hasher()
        for entry in order { orderHasher.combine(entry.id) }
        var originalHasher = Hasher()
        for entry in originalOrder { originalHasher.combine(entry.id) }
        return QueueSignature(count: order.count, orderHash: orderHasher.finalize(),
                              originalOrderHash: originalHasher.finalize(), repeatMode: repeatMode, shuffle: shuffle)
    }

    static let empty = QueueSignature(
        count: 0,
        orderHash: 0,
        originalOrderHash: 0,
        repeatMode: .off,
        shuffle: false
    )
}

/// Local persistence of the play queue (large, written on change) and playback position (small, written often).
struct SavedQueue: Codable, Sendable {
    var songs: [Song]
    /// Positions (into `songs`) in the original, un-shuffled order. Nil when not shuffled.
    var originalOrder: [Int]?
    var repeatMode: RepeatMode
    var shuffle: Bool
    var revision: UUID? = nil
    var entryIDs: [UUID]? = nil

    func positionIndex(_ saved: SavedPosition) -> Int? {
        if let revision {
            guard saved.queueRevision == revision, let entryID = saved.entryID,
                  let entryIDs, entryIDs.count == songs.count,
                  let index = entryIDs.firstIndex(of: entryID), entryIDs.lastIndex(of: entryID) == index else { return nil }
            return index
        }
        // Older snapshots stored only an index. Preserve their existing paused restore behavior.
        guard saved.queueRevision == nil, songs.indices.contains(saved.currentIndex) else { return nil }
        return saved.currentIndex
    }
}

struct SavedPosition: Codable, Sendable {
    var currentIndex: Int
    var position: TimeInterval
    var savedAt: Date
    var queueRevision: UUID? = nil
    var entryID: UUID? = nil
}

final class PlayQueueStore: @unchecked Sendable {
    private let queueURL: URL
    private let positionURL: URL
    private let ioQueue = DispatchQueue(label: "com.knightabdo.knightmusic.queuestore", qos: .utility)

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        queueURL = base.appendingPathComponent("PlayQueue.json")
        positionURL = base.appendingPathComponent("PlayPosition.json")
    }

    func save(_ queue: SavedQueue?, synchronous: Bool = false) {
        write(queue, to: queueURL, synchronous: synchronous)
    }

    func save(_ position: SavedPosition, synchronous: Bool = false) {
        write(position, to: positionURL, synchronous: synchronous)
    }

    struct Snapshot: Sendable {
        let order: [QueueEntry]
        let originalOrder: [QueueEntry]
        let repeatMode: RepeatMode
        let shuffle: Bool
        let position: SavedPosition?
        let matchingIndex: Int?
        let revision: UUID?
        let signature: QueueSignature?
    }

    func loadSnapshot() -> Snapshot? {
        ioQueue.sync {
            guard let saved = read(SavedQueue.self, from: queueURL), !saved.songs.isEmpty else { return nil }
            let validIDs = saved.entryIDs.flatMap { ids in
                ids.count == saved.songs.count && Set(ids).count == ids.count ? ids : nil
            }
            let entries = validIDs.map { ids in
                zip(saved.songs, ids).map { QueueEntry(song: $0.0, id: $0.1) }
            } ?? saved.songs.map(QueueEntry.init)
            let original = saved.originalOrder.map { positions in
                positions.compactMap { entries.indices.contains($0) ? entries[$0] : nil }
            } ?? entries
            let position = read(SavedPosition.self, from: positionURL)
            let index = position.flatMap { saved.positionIndex($0) }
            let revision = validIDs == nil ? nil : saved.revision
            let signature = revision.map { _ in
                QueueSignature.make(order: entries, originalOrder: original, repeatMode: saved.repeatMode,
                                    shuffle: saved.shuffle)
            }
            return Snapshot(order: entries, originalOrder: original, repeatMode: saved.repeatMode,
                            shuffle: saved.shuffle, position: position,
                            matchingIndex: index, revision: revision, signature: signature)
        }
    }

    private func write<T: Encodable & Sendable>(_ value: T?, to url: URL, synchronous: Bool = false) {
        let work: @Sendable () -> Void = {
            let data: Data?
            if let value {
                do {
                    data = try JSONEncoder().encode(value)
                } catch {
                    PlaybackLog.logger.error("Queue encode failed: \(error.localizedDescription)")
                    return
                }
            } else {
                data = nil
            }
            if let data {
                do {
                    try data.write(to: url, options: .atomic)
                } catch {
                    PlaybackLog.logger.error("Queue write failed: \(error.localizedDescription)")
                }
            } else {
                try? FileManager.default.removeItem(at: url)
            }
        }
        if synchronous {
            ioQueue.sync(execute: work)
        } else {
            ioQueue.async(execute: work)
        }
    }

    private func read<T: Decodable>(_ type: T.Type, from url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        do { return try JSONDecoder().decode(type, from: data) } catch {
            PlaybackLog.logger.error("Queue decode failed: \(error.localizedDescription)")
            return nil
        }
    }
}
