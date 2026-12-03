import Foundation
import os

/// Third animated-artwork source, after Apple's motion art (m8tec): clips the laptop's orfeo-artwork factory made.
/// Off with the `generatedArtworkEnabled` setting (default on).
enum OrfeoArtworkSource {
    static let enabledKey = "generatedArtworkEnabled"
    /// A miss is looked at again sooner than the usual 7 days, because the factory may publish art any time.
    static let retryInterval: TimeInterval = 6 * 3600

    enum Outcome { case published(square: Bool, tall: Bool), none, failed }

    private static let client = OSAllocatedUnfairLock<SubsonicClient?>(initialState: nil)

    /// Called by ServiceWiring whenever the session (server) changes.
    static func configure(client newClient: SubsonicClient?) {
        client.withLock { $0 = newClient }
    }

    static var isActive: Bool {
        let enabled = UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true
        return enabled && client.withLock { $0 } != nil
    }

    /// Downloads the published square (and, when there is one, tall) clip into the store's files.
    static func fetch(albumId: String, square: URL, tall: URL) async -> Outcome {
        guard isActive, let client = client.withLock({ $0 }) else { return .none }
        switch await download(client.artworkFileURL(albumId: albumId, file: "square.mp4"), to: square) {
        case .none: return .none
        case .failed: return .failed
        case .published:
            let gotTall = await download(client.artworkFileURL(albumId: albumId, file: "tall.mp4"), to: tall)
            if case .published = gotTall { return .published(square: true, tall: true) }
            return .published(square: true, tall: false)
        }
    }

    private static func download(_ url: URL?, to destination: URL) async -> Outcome {
        guard let url else { return .none }
        do {
            let (temp, response) = try await URLSession.shared.download(for: URLRequest(url: url, timeoutInterval: 60))
            defer { try? FileManager.default.removeItem(at: temp) }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if code == 404 { return .none }
            guard code == 200 else {
                Log.warning("generated artwork: HTTP \(code)", .artwork)
                return .failed
            }
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.moveItem(at: temp, to: destination)
            return .published(square: true, tall: false)
        } catch {
            // The factory lives on a laptop that is often asleep; that is normal, not an error for the user.
            Log.info("generated artwork unreachable: \(error.localizedDescription)", .artwork)
            return .failed
        }
    }
}
