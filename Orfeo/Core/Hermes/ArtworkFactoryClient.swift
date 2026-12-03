import Foundation

/// Talks to the artwork factory on the Navidrome host (docs/artwork-api.md) for Knight's chat cards.
struct ArtworkFactoryClient: Sendable {
    struct Files: Decodable, Hashable, Sendable {
        var square: String?
        var tall: String?
        var poster: String?
    }

    struct Job: Decodable, Hashable, Sendable, Identifiable {
        var id: String
        var albumId: String?
        var variant: Int?
        var state: String
        var step: String?
        var progress: Double?
        var note: String?
        var error: String?
        var files: Files?
    }

    struct AlbumArtwork: Decodable, Hashable, Sendable {
        var albumId: String
        var state: String
        var job: Job?
        var files: Files?
        var variants: [Job]?
    }

    enum Failure: LocalizedError {
        case noServer
        case server(String)

        var errorDescription: String? {
            switch self {
            case .noServer: "Not connected to your server."
            case .server(let message): message
            }
        }
    }

    let client: SubsonicClient

    func album(_ albumId: String) async throws -> AlbumArtwork {
        try await send("v1/albums/" + Self.escape(albumId), body: nil)
    }

    func use(albumId: String, jobId: String) async throws -> AlbumArtwork {
        try await send("v1/albums/" + Self.escape(albumId) + "/use", body: ["jobId": jobId])
    }

    func redo(albumId: String, note: String) async throws -> Job {
        struct Wrapped: Decodable { var job: Job }
        let wrapped: Wrapped = try await send("v1/albums/" + Self.escape(albumId) + "/redo", body: ["note": note])
        return wrapped.job
    }

    /// A job's `files` path (`/artwork/<id>/square.mp4`) as an authenticated URL.
    func fileURL(_ path: String) -> URL? { client.artworkURL(path: path) }

    private func send<T: Decodable>(_ path: String, body: [String: String]?) async throws -> T {
        guard let url = client.artworkURL(path: path) else { throw Failure.noServer }
        var request = URLRequest(url: url, timeoutInterval: 20)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error
            throw Failure.server(message ?? "The artwork factory answered \(code).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private struct ErrorBody: Decodable { var error: String }

    private static func escape(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
    }
}
