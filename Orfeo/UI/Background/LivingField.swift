import SwiftUI
import simd

/// The math of the living background, first ported from the web recipe (`art/orfeo-concepts/breathe/index.html`)
/// and tuned in phase 6 to be clearly visible: 4 large gaussian color blobs drift over the darkest cover color,
/// a soft warp keeps it organic and the whole field breathes.
/// SwiftUI has no per-pixel shader here, so the field is sampled on a mesh grid and MeshGradient
/// interpolates between the samples.
enum LivingField {
    static let side = 6

    struct Look: Equatable {
        var dim: Float
        var breath: Float   // 0 = still (Reduce Motion), 1 = full breath
    }

    /// `time` is the scaled clock in seconds; `aspect` is width / height of the drawing area.
    static func mesh(palette c: [SIMD3<Float>], time t: Float, aspect a: Float, look: Look)
        -> (points: [SIMD2<Float>], colors: [Color]) {
        var points: [SIMD2<Float>] = []
        var colors: [Color] = []
        points.reserveCapacity(side * side)
        colors.reserveCapacity(side * side)
        let last = Float(side - 1)
        let inhale = look.dim * (1 + look.breath * 0.06 * sin(t * 0.7))

        for row in 0..<side {
            for col in 0..<side {
                var u = Float(col) / last
                var v = Float(row) / last
                // Interior points wander; edge points stay put so the field always covers the screen.
                let fi = Float(row * side + col)
                if col > 0 && col < side - 1 { u += 0.05 * sin(t * 0.45 + fi * 1.7) }
                if row > 0 && row < side - 1 { v += 0.05 * cos(t * 0.38 + fi * 2.3) }
                points.append(SIMD2(u, v))

                var p = SIMD2(u * a, 1 - v)
                p += 0.09 * SIMD2(sin(p.y * 2.7 + t * 0.33), cos(p.x * 2.3 - t * 0.29))
                // A thin base: the blobs carry the color, so neighbouring blobs keep their contrast.
                var sum = c[0] * 0.12
                var weight: Float = 0.12
                for i in 1..<min(5, c.count) {
                    let f = Float(i)
                    // Orbits of ~20–30 s at Normal speed: you see a blob travel within 2–3 s.
                    let o = SIMD2(0.5 * a + 0.42 * a * sin(t * (0.16 + f * 0.035) + f * 1.9),
                                  0.5 + 0.40 * cos(t * (0.13 + f * 0.03) + f * 2.6))
                    let r = 0.52 * (1 + look.breath * 0.18 * sin(t * 0.7 + f * 1.4))
                    let d = simd_length(p - o) / r
                    let k = exp(-d * d * 2.0)
                    sum += c[i] * k
                    weight += k
                }
                let rgb = simd_clamp(sum / weight * inhale, SIMD3(repeating: 0), SIMD3(repeating: 1))
                colors.append(Color(.sRGB, red: Double(rgb.x), green: Double(rgb.y), blue: Double(rgb.z)))
            }
        }
        return (points, colors)
    }

    /// Intensity and appearance adjustments, applied once per palette (not per frame).
    /// Light: bright pastels that still carry real color (never grey). Dark: deep, saturated color.
    static func adjust(_ palette: CoverPalette, intensity: LivingBackgroundSettings.Intensity,
                       light: Bool) -> [SIMD3<Float>] {
        let n = palette.colors.count
        return palette.colors.enumerated().map { index, rgb in
            var (h, s, l) = CoverPalette.hsl(Double(rgb.x), Double(rgb.y), Double(rgb.z))
            // Chromatic colors get a saturation floor; true greys (black-and-white covers) stay grey.
            let chromatic = s > 0.10
            s = min(1, (chromatic ? max(s, 0.5) : s) * Double(intensity.saturation))
            // Spread lightness by rank (input is sorted dark → light) so blobs differ clearly.
            let rank = n > 1 ? Double(index) / Double(n - 1) : 0.5
            if light {
                l = intensity.lightFloor + 0.20 * (0.5 * rank + 0.5 * min(1, max(0, (l - 0.16) / 0.5)))
                if chromatic { s = max(s, 0.62) }
            } else {
                l = 0.20 + 0.36 * (0.5 * rank + 0.5 * min(1, max(0, (l - 0.16) / 0.5)))
            }
            let (r, g, b) = CoverPalette.rgb(h, s, l)
            return SIMD3(Float(r), Float(g), Float(b))
        }
    }

    static func mix(_ a: [SIMD3<Float>], _ b: [SIMD3<Float>], _ k: Float) -> [SIMD3<Float>] {
        guard a.count == b.count else { return b }
        return zip(a, b).map { $0 + ($1 - $0) * k }
    }

    static func ease(_ x: Float) -> Float {
        x < 0.5 ? 2 * x * x : 1 - pow(-2 * x + 2, 2) / 2
    }
}
