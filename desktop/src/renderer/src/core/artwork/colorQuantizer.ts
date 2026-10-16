export interface RGB {
  r: number
  g: number
  b: number
}

export interface HSB {
  h: number
  s: number
  b: number
}

export function rgbToHsb(r: number, g: number, b: number): HSB {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const br = max
  const sat = max === 0 ? 0 : delta / max
  let hue = 0
  if (delta !== 0) {
    if (max === r) {
      hue = ((g - b) / delta) % 6
    } else if (max === g) {
      hue = (b - r) / delta + 2
    } else {
      hue = (r - g) / delta + 4
    }
    hue = hue / 6
    if (hue < 0) hue += 1
  }
  return { h: hue, s: sat, b: br }
}

export function hsbToRgb(h: number, s: number, b: number): RGB {
  const c = b * s
  const hPrime = ((h * 6) % 6 + 6) % 6
  const x = c * (1 - Math.abs((hPrime % 2) - 1))
  let r1 = 0
  let g1 = 0
  let b1 = 0
  if (hPrime < 1) {
    r1 = c
    g1 = x
    b1 = 0
  } else if (hPrime < 2) {
    r1 = x
    g1 = c
    b1 = 0
  } else if (hPrime < 3) {
    r1 = 0
    g1 = c
    b1 = x
  } else if (hPrime < 4) {
    r1 = 0
    g1 = x
    b1 = c
  } else if (hPrime < 5) {
    r1 = x
    g1 = 0
    b1 = c
  } else {
    r1 = c
    g1 = 0
    b1 = x
  }
  const m = b - c
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  }
}

export function rgbToHex(rgb: RGB): string {
  const hex = (n: number) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, '0')
  return `#${hex(rgb.r)}${hex(rgb.g)}${hex(rgb.b)}`
}

/**
 * Keeps hue, lifts dull colors and pulls bright ones down so white text reads on any of them.
 * Port of ArtworkPalette.legible from Swift.
 */
export function legible(h: number, s: number, b: number): HSB {
  const sat = s < 0.12 ? s : Math.max(s, 0.35)
  return {
    h,
    s: Math.min(1, sat),
    b: Math.min(0.62, Math.max(0.22, b))
  }
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b)
  return Math.min(d, 1 - d)
}

export const FALLBACK_COLORS = ['#393e4d', '#212429']

/**
 * Extracts 2-4 dominant colors from pixels, ported from ArtworkPalette.swift.
 */
export function quantizePalette(pixels: RGB[]): string[] {
  if (!pixels || pixels.length === 0) return FALLBACK_COLORS

  const k = 6
  const sorted = [...pixels].sort(
    (p1, p2) => (0.299 * p1.r + 0.587 * p1.g + 0.114 * p1.b) - (0.299 * p2.r + 0.587 * p2.g + 0.114 * p2.b)
  )

  let centers: RGB[] = []
  for (let c = 0; c < k; c++) {
    const idx = Math.min(sorted.length - 1, Math.floor(((c * 2 + 1) * sorted.length) / (k * 2)))
    centers.push({ r: sorted[idx].r, g: sorted[idx].g, b: sorted[idx].b })
  }

  const assign = new Int32Array(pixels.length)
  for (let iter = 0; iter < 8; iter++) {
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i]
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < k; c++) {
        const center = centers[c]
        const dr = p.r - center.r
        const dg = p.g - center.g
        const db = p.b - center.b
        const d = dr * dr + dg * dg + db * db
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
      assign[i] = best
    }

    const sums = Array.from({ length: k }, () => [0, 0, 0, 0])
    for (let i = 0; i < pixels.length; i++) {
      const c = assign[i]
      const p = pixels[i]
      sums[c][0] += p.r
      sums[c][1] += p.g
      sums[c][2] += p.b
      sums[c][3] += 1
    }

    for (let c = 0; c < k; c++) {
      if (sums[c][3] > 0) {
        centers[c] = {
          r: sums[c][0] / sums[c][3],
          g: sums[c][1] / sums[c][3],
          b: sums[c][2] / sums[c][3]
        }
      }
    }
  }

  const counts = new Float64Array(k)
  for (let i = 0; i < assign.length; i++) {
    counts[assign[i]] += 1
  }

  interface Candidate {
    hsb: HSB
    hue: number
    brightness: number
    score: number
  }

  const candidates: Candidate[] = []
  for (let c = 0; c < k; c++) {
    if (counts[c] <= 0) continue
    const hsb = rgbToHsb(centers[c].r, centers[c].g, centers[c].b)
    const share = counts[c] / pixels.length
    const midLuma = 1 - Math.abs(hsb.b - 0.55) * 1.4
    const score = (0.15 + share) * (0.25 + hsb.s) * Math.max(0.1, midLuma)
    const leg = legible(hsb.h, hsb.s, hsb.b)
    candidates.push({
      hsb: leg,
      hue: hsb.h,
      brightness: leg.b,
      score
    })
  }

  candidates.sort((a, b) => b.score - a.score)

  const picked: Candidate[] = []
  for (const cand of candidates) {
    const distinct = picked.every(
      (p) => hueDistance(p.hue, cand.hue) > 0.06 || Math.abs(p.brightness - cand.brightness) > 0.2
    )
    if (distinct) picked.push(cand)
    if (picked.length === 4) break
  }

  if (picked.length < 2 && picked.length > 0) {
    const first = picked[0]
    const darkerB = Math.max(0.14, first.hsb.b * 0.45)
    picked.push({
      hsb: { h: first.hsb.h, s: first.hsb.s, b: darkerB },
      hue: first.hue,
      brightness: darkerB,
      score: 0
    })
  }

  if (picked.length === 0) return FALLBACK_COLORS

  picked.sort((a, b) => b.brightness - a.brightness)
  return picked.map((p) => rgbToHex(hsbToRgb(p.hsb.h, p.hsb.s, p.hsb.b)))
}
