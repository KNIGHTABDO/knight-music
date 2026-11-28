import Foundation

struct PendingImport: Codable, Sendable {
    let song: Song
    let force: Bool
    let accountId: UUID
    let existingSongIds: Set<String>
    let conversationId: String?
    let baselineID: UUID?
}

/// Survives iOS closing the app while a song is still being added.
enum PendingImportsFile {
    private struct Snapshot: Codable {
        struct Entry: Codable {
            let song: Song
            let force: Bool
            let accountId: UUID
            let conversationId: String?
            let baselineID: UUID
        }

        let entries: [Entry]
        let baselines: [UUID: Set<String>]

        init(_ imports: [PendingImport]) {
            var baselines: [UUID: Set<String>] = [:]
            entries = imports.map { item in
                let id = item.baselineID ?? UUID()
                if baselines[id] == nil { baselines[id] = item.existingSongIds }
                return Entry(song: item.song, force: item.force, accountId: item.accountId,
                             conversationId: item.conversationId, baselineID: id)
            }
            self.baselines = baselines
        }

        func imports() throws -> [PendingImport] {
            try entries.map { entry in
                guard let ids = baselines[entry.baselineID] else { throw CocoaError(.fileReadCorruptFile) }
                return PendingImport(song: entry.song, force: entry.force, accountId: entry.accountId,
                                     existingSongIds: ids, conversationId: entry.conversationId, baselineID: entry.baselineID)
            }
        }
    }

    private static let queue = DispatchQueue(label: "com.knightabdo.knightmusic.pending-imports", qos: .utility)
    private static var url: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("pending-imports.json")
    }

    static func load() -> [PendingImport] {
        guard let url else { return [] }
        do {
            let data = try Data(contentsOf: url)
            let decoder = JSONDecoder()
            if data.first(where: { ![UInt8(0x20), 0x09, 0x0A, 0x0D].contains($0) }) == 0x5B { return try decoder.decode([PendingImport].self, from: data) }
            return try decoder.decode(Snapshot.self, from: data).imports()
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return []
        } catch {
            Log.api.warning("Couldn’t read pending imports: \(error.localizedDescription)")
            return []
        }
    }

    static func save(_ imports: [PendingImport], completion: @escaping @Sendable (Bool) -> Void) {
        queue.async {
            do {
                guard let url else { throw CocoaError(.fileNoSuchFile) }
                if imports.isEmpty {
                    if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
                } else {
                    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try JSONEncoder().encode(Snapshot(imports)).write(to: url, options: .atomic)
                }
                completion(true)
            } catch {
                Log.api.warning("Couldn’t save pending imports: \(error.localizedDescription)")
                completion(false)
            }
        }
    }
}
