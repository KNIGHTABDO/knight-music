import Foundation

/// The parts of the orfeo-artwork factory API the app uses (see docs/artwork-api.md).
struct OrfeoArtworkJob: Decodable, Hashable, Sendable {
    var id: String
    var albumId: String
    var album: String?
    var artist: String?
    var state: String
    var step: String?
    var progress: Double?
    var note: String?
    var error: String?
}

struct OrfeoArtworkStatus: Decodable, Sendable {
    var paused: Bool
    var pauseReason: String?
    var counts: [String: Int]
    var current: [OrfeoArtworkJob]
}

struct OrfeoAlbumArtwork: Decodable, Sendable {
    var albumId: String
    var state: String
    var job: OrfeoArtworkJob?
}

enum OrfeoArtworkError: LocalizedError {
    case noServer
    case server(String)

    var errorDescription: String? {
        switch self {
        case .noServer: return "Not connected to a server."
        case .server(let message): return "Artwork factory: \(message)"
        }
    }
}

enum OrfeoArtworkAPI {
    private struct ErrorBody: Decodable { var error: String }
    private struct RedoBody: Encodable { var note: String? }
    private struct RedoAnswer: Decodable { var job: OrfeoArtworkJob }

    static func status(_ client: SubsonicClient?) async throws -> OrfeoArtworkStatus {
        try await send(client, path: "status", body: Optional<RedoBody>.none)
    }

    static func album(_ client: SubsonicClient?, albumId: String) async throws -> OrfeoAlbumArtwork {
        try await send(client, path: "albums/\(SubsonicClient.artworkPathSegment(albumId))", body: Optional<RedoBody>.none)
    }

    /// Asks for a new variant of the album's art (high priority). `note` steers it, e.g. "make it rainy".
    static func redo(_ client: SubsonicClient?, albumId: String, note: String?) async throws -> OrfeoArtworkJob {
        let path = "albums/\(SubsonicClient.artworkPathSegment(albumId))/redo"
        let answer: RedoAnswer = try await send(client, path: path, body: RedoBody(note: note))
        return answer.job
    }

    private static func send<Answer: Decodable, Body: Encodable>(_ client: SubsonicClient?, path: String,
                                                                 body: Body?) async throws -> Answer {
        guard let url = client?.artworkAPIURL(path: path) else { throw OrfeoArtworkError.noServer }
        var request = URLRequest(url: url, timeoutInterval: 20)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error ?? "HTTP \(code)"
            throw OrfeoArtworkError.server(message)
        }
        return try JSONDecoder().decode(Answer.self, from: data)
    }
}
