import Foundation
import GRDB

/// One background-built index shared by every visible YouTube list. No network or row-level DB reads.
/// Holds only the matching columns, so matched songs must be re-read in full before playing them.
struct YouTubeLibraryIndex: Sendable, Equatable {
    /// Content hash of the indexed rows: identical rebuilds compare equal and don't invalidate views.
    let revision: Int
    private struct MatchFields: Equatable, Sendable {
        let id: String
        let artist: String?
        let album: String?
        let duration: Int?
        let versions: Set<String>
    }

    private var titles: [String: [MatchFields]]
    private var videoIDs: [String: String]

    private nonisolated(unsafe) static let videoIDRegex = try! NSRegularExpression(pattern: #"\[([A-Za-z0-9_-]{11})\]"#)

    static let empty = YouTubeLibraryIndex(revision: 0, titles: [:], videoIDs: [:])

    init(songs: [Song]) {
        var hasher = Hasher()
        titles = [:]
        videoIDs = [:]
        for song in songs where !song.isYouTube {
            hasher.combine(song.id)
            hasher.combine(song.title)
            hasher.combine(song.artist)
            hasher.combine(song.album)
            hasher.combine(song.duration)
            hasher.combine(song.path)
            let fields = MatchFields(id: song.id, artist: song.artist, album: song.album,
                                     duration: song.duration, versions: NavidromeImportCenter.versionTags(song.title))
            titles[Self.titleKey(song.title), default: []].append(fields)
            // Imports retain the source video ID in yt-dlp's [id] filename.
            if let path = song.path,
               let match = Self.videoIDRegex.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)),
               let range = Range(match.range(at: 1), in: path) {
                videoIDs[String(path[range])] = song.id
            }
        }
        revision = hasher.finalize()
    }

    private init(revision: Int, titles: [String: [MatchFields]], videoIDs: [String: String]) {
        self.revision = revision
        self.titles = titles
        self.videoIDs = videoIDs
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.revision == rhs.revision
    }

    func matches(_ songs: [Song]) -> [String: String] {
        var result: [String: String] = [:]
        for source in songs where source.isYouTube {
            if Task.isCancelled { return [:] }
            if let id = source.youTubeVideoId, let exact = videoIDs[id] {
                result[source.id] = exact
                continue
            }
            let candidates = titles[Self.titleKey(source.title)] ?? []
            let versions = NavidromeImportCenter.versionTags(source.title)
            result[source.id] = candidates.first { candidate in
                guard candidate.versions == versions,
                      let artist = source.artist, let other = candidate.artist,
                      ArrivalWatcher.artistOverlaps(trackArtist: artist, songArtist: other) else { return false }
                if let album = source.album, !album.isEmpty, let actual = candidate.album, !actual.isEmpty,
                   ArrivalWatcher.normalize(album) != ArrivalWatcher.normalize(actual) { return false }
                if let duration = source.duration, duration > 0, let actual = candidate.duration, actual > 0 {
                    return abs(duration - actual) <= max(10, duration / 20)
                }
                return true
            }?.id
        }
        return result
    }

    private static func titleKey(_ title: String) -> String {
        var base = title
        if let dash = title.range(of: " - ", options: .backwards),
           !NavidromeImportCenter.versionTags(String(title[dash.upperBound...])).isEmpty {
            base = String(title[..<dash.lowerBound])
        }
        return ArrivalWatcher.normalize(base)
    }
}

extension LibraryRepository {
    func youTubeLibraryIndex() -> LiveQuery<YouTubeLibraryIndex> {
        query("youtube-library-index", initial: .empty) { db in
            // Preserve match precedence while observing only the matching columns.
            YouTubeLibraryIndex(songs: try Song.fetchAll(db, sql: """
                SELECT id, title, artist, album, duration, path FROM song ORDER BY rowid
                """))
        }
    }
}
