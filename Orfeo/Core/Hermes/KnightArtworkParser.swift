import Foundation

/// An animated-cover job Knight ordered from the artwork factory; the chat shows it as a live card.
struct ArtworkJobRef: Codable, Hashable, Identifiable, Sendable {
    var id: String { albumId + ":" + (jobId ?? "") }
    var albumId: String
    var jobId: String?
    var album: String?
    var artist: String?
    var state: String?
}

/// Parses and strips the ```knight-artwork ... ``` block that orfeo-brain ends a reply with.
enum KnightArtworkParser {
    struct ParseResult: Sendable {
        let cleanedText: String
        let jobs: [ArtworkJobRef]
    }

    static func parse(_ text: String) -> ParseResult {
        guard let regex = try? NSRegularExpression(pattern: "```knight-artwork([\\s\\S]*?)```") else {
            return ParseResult(cleanedText: text, jobs: [])
        }
        let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
        guard !matches.isEmpty else { return ParseResult(cleanedText: text, jobs: []) }

        var jobs: [ArtworkJobRef] = []
        var cleaned = text
        // Every block is stripped (the brief allows one per reply, but stray copies must not leak into the text);
        // walk backwards so earlier ranges stay valid.
        for match in matches.reversed() {
            if let inner = Range(match.range(at: 1), in: text) {
                jobs.insert(contentsOf: decode(String(text[inner])), at: 0)
            }
            if let whole = Range(match.range, in: cleaned) { cleaned.removeSubrange(whole) }
        }
        var seen = Set<String>()
        jobs = jobs.filter { seen.insert($0.id).inserted }
        return ParseResult(cleanedText: cleaned.trimmingCharacters(in: .whitespacesAndNewlines), jobs: jobs)
    }

    private static func decode(_ raw: String) -> [ArtworkJobRef] {
        guard let data = raw.trimmingCharacters(in: .whitespacesAndNewlines).data(using: .utf8) else { return [] }
        let decoder = JSONDecoder()
        if let list = try? decoder.decode([ArtworkJobRef].self, from: data) { return list }
        if let one = try? decoder.decode(ArtworkJobRef.self, from: data) { return [one] }
        Log.artwork.warning("Knight sent an artwork block that isn't valid JSON")
        return []
    }
}
