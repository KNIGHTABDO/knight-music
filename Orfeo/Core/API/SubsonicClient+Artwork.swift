import Foundation

/// URLs for the laptop's orfeo-artwork factory (docs/artwork-api.md). It sits next to AutoMix: same host and
/// Subsonic auth, port 4535 on the LAN, or the `/artwork` Funnel path when the server is reached over HTTPS.
extension SubsonicClient {
    /// A generated file: `square.mp4`, `tall.mp4` or `poster.jpg`. 404 until the album has published art.
    nonisolated func artworkFileURL(albumId: String, file: String) -> URL? {
        artworkURL(path: "/artwork/\(Self.artworkPathSegment(albumId))/\(file)")
    }

    /// The JSON API, e.g. `status` or `albums/<id>/redo`.
    nonisolated func artworkAPIURL(path: String) -> URL? {
        artworkURL(path: "/artwork/v1/" + path)
    }

    nonisolated static func artworkPathSegment(_ id: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/")
        return id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
    }

    /// Reuses the AutoMix builder (auth query + port rule) and swaps in the factory's path and port.
    private nonisolated func artworkURL(path: String) -> URL? {
        guard let base = autoMixURL(path: ""),
              var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        if comps.port == 4534 { comps.port = 4535 }
        comps.percentEncodedPath = path
        return comps.url
    }
}
