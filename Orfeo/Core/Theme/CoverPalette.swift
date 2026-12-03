import GRDB
import UIKit

/// The 5 cover colors the living background is painted with, darkest first (it is the base).
/// Ported from the approved web recipe (`art/orfeo-concepts/breathe/index.html`, `palette()`).
struct CoverPalette: Sendable, Equatable {
    /// Linear 0…1 RGB, exactly 5 entries, sorted dark → light.
    var colors: [SIMD3<Float>]

    static let count = 5

    static let fallback = CoverPalette(colors: [
        SIMD3(0.07, 0.07, 0.10), SIMD3(0.16, 0.12, 0.22), SIMD3(0.22, 0.14, 0.30),
        SIMD3(0.30, 0.10, 0.18), SIMD3(0.40, 0.16, 0.26)
    ])

    // MARK: Lookup (memory → GRDB → decode)

    private static let memory = CoverPaletteMemory()
    @MainActor private static var recent: [String: CoverPalette] = [:]

    /// Already-known palette, so a view's first frame has the right colors (no fade from the fallback).
    @MainActor static func cached(key: String?) -> CoverPalette? {
        guard let key else { return nil }
        return recent[key]
    }

    /// Cache key: the album id when known (stable across songs), otherwise the cover art id.
    static func key(albumId: String?, coverArt: String?) -> String? {
        if let albumId, !albumId.isEmpty { return "a:" + albumId }
        if let coverArt, !coverArt.isEmpty { return "c:" + coverArt }
        return nil
    }

    static func palette(albumId: String?, coverArt: String?) async -> CoverPalette {
        guard let key = key(albumId: albumId, coverArt: coverArt) else { return .fallback }
        if let hit = await memory.get(key) { return hit }
        let database = await MainActor.run { AppModel.shared?.database }
        if let database, let stored = await load(key, from: database) {
            await remember(stored, key)
            return stored
        }
        guard let coverArt, !coverArt.isEmpty,
              let image = await ArtworkLoader.shared.image(coverArt: coverArt, size: 120) else { return .fallback }
        let result = await Task.detached(priority: .utility) { CoverPalette.extract(from: image) }.value
        await remember(result, key)
        if let database { await store(result, key, in: database) }
        return result
    }

    private static func remember(_ palette: CoverPalette, _ key: String) async {
        await memory.put(palette, for: key)
        await MainActor.run { recent[key] = palette }
    }

    // MARK: GRDB cache (instant offline)

    private static func load(_ key: String, from database: LibraryDatabase) async -> CoverPalette? {
        do {
            let text = try await database.pool.read { db in
                try String.fetchOne(db, sql: "SELECT colors FROM coverPalette WHERE key = ?", arguments: [key])
            }
            return text.flatMap(decode)
        } catch {
            Log.database.error("coverPalette read failed: \(error)")
            return nil
        }
    }

    private static func store(_ palette: CoverPalette, _ key: String, in database: LibraryDatabase) async {
        let text = encode(palette)
        do {
            try await database.pool.write { db in
                try db.execute(sql: """
                    INSERT INTO coverPalette(key, colors) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET colors = excluded.colors
                    """, arguments: [key, text])
            }
        } catch {
            Log.database.error("coverPalette write failed: \(error)")
        }
    }

    /// "r,g,b;r,g,b;…" with 3 decimals: tiny and readable in a DB browser.
    static func encode(_ p: CoverPalette) -> String {
        p.colors.map { String(format: "%.3f,%.3f,%.3f", $0.x, $0.y, $0.z) }.joined(separator: ";")
    }

    static func decode(_ text: String) -> CoverPalette? {
        let colors: [SIMD3<Float>] = text.split(separator: ";").compactMap { part in
            let v = part.split(separator: ",").compactMap { Float($0) }
            return v.count == 3 ? SIMD3(v[0], v[1], v[2]) : nil
        }
        return colors.count == count ? CoverPalette(colors: colors) : nil
    }

    // MARK: Extraction (hue/lightness buckets over a 56x56 downsample)

    static func extract(from image: UIImage) -> CoverPalette {
        let side = 56
        guard let cg = image.cgImage else { return .fallback }
        var raw = [UInt8](repeating: 0, count: side * side * 4)
        let drew = raw.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                      bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drew else { return .fallback }

        struct Bucket { var r = 0.0, g = 0.0, b = 0.0, n = 0.0 }
        var buckets: [String: Bucket] = [:]
        for i in stride(from: 0, to: raw.count, by: 4) {
            let r = Double(raw[i]), g = Double(raw[i + 1]), b = Double(raw[i + 2])
            let (h, s, l) = hsl(r / 255, g / 255, b / 255)
            if l < 0.06 { continue }
            let key = s < 0.16 ? "g\(Int((l * 4).rounded()))" : "\(Int((h / 24).rounded()))-\(Int((l * 3).rounded()))"
            var e = buckets[key] ?? Bucket()
            e.r += r; e.g += g; e.b += b; e.n += 1
            buckets[key] = e
        }

        struct Candidate { var rgb: (Double, Double, Double); var h, s, l, w: Double }
        let candidates: [Candidate] = buckets.values.map { e in
            let c = (e.r / e.n, e.g / e.n, e.b / e.n)
            let (h, s, l) = hsl(c.0 / 255, c.1 / 255, c.2 / 255)
            return Candidate(rgb: c, h: h, s: s, l: l, w: e.n * (0.35 + s))
        }.sorted { $0.w > $1.w }

        var pick: [Candidate] = []
        for p in candidates where pick.count < count {
            let distinct = pick.allSatisfy { q in
                let d = (q.rgb.0 - p.rgb.0, q.rgb.1 - p.rgb.1, q.rgb.2 - p.rgb.2)
                return (d.0 * d.0 + d.1 * d.1 + d.2 * d.2).squareRoot() > 46
            }
            if distinct { pick.append(p) }
        }
        while pick.count < count {
            var p = pick.isEmpty ? Candidate(rgb: (77, 77, 77), h: 0, s: 0, l: 0.3, w: 0) : pick[pick.count % pick.count]
            p.l *= 0.6
            pick.append(p)
        }
        // Richer, never washed out, never mud; darkest first.
        let colors = pick
            .map { (h: $0.h, s: min(1, $0.s * 1.2), l: min(0.66, max(0.16, $0.l))) }
            .sorted { $0.l < $1.l }
            .map { p -> SIMD3<Float> in
                let (r, g, b) = rgb(p.h, p.s, p.l)
                return SIMD3(Float(r), Float(g), Float(b))
            }
        return CoverPalette(colors: colors)
    }

    static func hsl(_ r: Double, _ g: Double, _ b: Double) -> (Double, Double, Double) {
        let M = max(r, g, b), m = min(r, g, b), l = (M + m) / 2, d = M - m
        if d == 0 { return (0, 0, l) }
        let s = d / (1 - abs(2 * l - 1))
        var h: Double
        if M == r { h = ((g - b) / d).truncatingRemainder(dividingBy: 6) }
        else if M == g { h = (b - r) / d + 2 }
        else { h = (r - g) / d + 4 }
        h = (h * 60 + 360).truncatingRemainder(dividingBy: 360)
        return (h, s, l)
    }

    static func rgb(_ h: Double, _ s: Double, _ l: Double) -> (Double, Double, Double) {
        let c = (1 - abs(2 * l - 1)) * s
        let x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1))
        let m = l - c / 2
        let (a, b, d): (Double, Double, Double) =
            h < 60 ? (c, x, 0) : h < 120 ? (x, c, 0) : h < 180 ? (0, c, x) : h < 240 ? (0, x, c) : h < 300 ? (x, 0, c) : (c, 0, x)
        return (a + m, b + m, d + m)
    }
}

private actor CoverPaletteMemory {
    private var entries: [String: CoverPalette] = [:]
    func get(_ key: String) -> CoverPalette? { entries[key] }
    func put(_ palette: CoverPalette, for key: String) { entries[key] = palette }
}
