import SwiftUI
import simd

/// The math of the living background, ported from the approved WebGL recipe
/// (`art/orfeo-concepts/breathe/index.html`): 4 gaussian color blobs drift over the darkest cover color,
/// a soft warp keeps it organic and the whole field breathes about every 10 s.
/// SwiftUI has no per-pixel shader here, so the field is sampled on a mesh grid and MeshGradient
/// interpolates between the samples.
enum LivingField {
    static let side = 5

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
        let inhale = look.dim + look.breath * 0.05 * sin(t * 0.6)

        for row in 0..<side {
            for col in 0..<side {
                var u = Float(col) / last
                var v = Float(row) / last
                // Interior points wander a little; edge points slide only along their edge.
                let fi = Float(row * side + col)
                if col > 0 && col < side - 1 { u += 0.045 * sin(t * 0.13 + fi * 1.7) }
                if row > 0 && row < side - 1 { v += 0.045 * cos(t * 0.11 + fi * 2.3) }
                points.append(SIMD2(u, v))

                var p = SIMD2(u * a, 1 - v)
                p += 0.07 * SIMD2(sin(p.y * 2.7 + t * 0.11), cos(p.x * 2.3 - t * 0.09))
                var sum = c[0] * 0.35
                var weight: Float = 0.35
                for i in 1..<min(5, c.count) {
                    let f = Float(i)
                    let o = SIMD2(0.5 * a + 0.36 * a * sin(t * (0.045 + f * 0.011) + f * 1.9),
                                  0.5 + 0.36 * cos(t * (0.038 + f * 0.009) + f * 2.6))
                    let r = 0.46 * (1 + look.breath * 0.16 * sin(t * 0.6 + f * 1.4))
                    let d = simd_length(p - o) / r
                    let k = exp(-d * d * 1.5)
                    sum += c[i] * k
                    weight += k
                }
                let rgb = simd_clamp(sum / weight * inhale, SIMD3(repeating: 0), SIMD3(repeating: 1))
                colors.append(Color(.sRGB, red: Double(rgb.x), green: Double(rgb.y), blue: Double(rgb.z)))
            }
        }
        return (points, colors)
    }

    /// Intensity and light-appearance adjustments, applied once per palette (not per frame).
    static func adjust(_ palette: CoverPalette, saturation: Float, light: Bool) -> [SIMD3<Float>] {
        palette.colors.map { rgb in
            var (h, s, l) = CoverPalette.hsl(Double(rgb.x), Double(rgb.y), Double(rgb.z))
            s = min(1, s * Double(saturation))
            if light {
                // Pale and airy so dark text stays legible: lift lightness, soften saturation.
                s *= 0.7
                l = 0.80 + l * 0.16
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
