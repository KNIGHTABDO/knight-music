export interface VariantStream {
  width: number
  height: number
  bandwidth: number
  uri: string
}

/**
 * Parses master playlist text and picks the avc1 variant ≈1080px:
 * "choose H.264 (avc1) ≈1080px (largest ≤ 1080 if available, else smallest avc1)"
 */
export function pickVariant(masterText: string, masterUrl: string): string | null {
  const lines = masterText.split(/\r?\n/).map((l) => l.trim())
  const variants: VariantStream[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Filter to EXT-X-STREAM-INF lines containing avc1
    if (line.startsWith('#EXT-X-STREAM-INF:') && line.includes('avc1')) {
      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/)
      const bwMatch = line.match(/(?:[:,]|^)BANDWIDTH=(\d+)/)
      let uriLine = ''
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j] && !lines[j].startsWith('#')) {
          uriLine = lines[j]
          break
        }
      }
      if (resMatch && uriLine) {
        try {
          const resolvedUri = new URL(uriLine, masterUrl).toString()
          variants.push({
            width: parseInt(resMatch[1], 10),
            height: parseInt(resMatch[2], 10),
            bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : Infinity,
            uri: resolvedUri
          })
        } catch {
          // ignore malformed URI
        }
      }
    }
  }

  if (variants.length === 0) return null

  const targetWidth = 1080
  const atOrUnder1080 = variants.filter((v) => v.width <= targetWidth)

  if (atOrUnder1080.length > 0) {
    // largest <= 1080; for ties, choose lowest bandwidth
    atOrUnder1080.sort((a, b) => {
      if (b.width !== a.width) return b.width - a.width
      return a.bandwidth - b.bandwidth
    })
    return atOrUnder1080[0].uri
  }

  // Else smallest avc1
  variants.sort((a, b) => {
    if (a.width !== b.width) return a.width - b.width
    return a.bandwidth - b.bandwidth
  })
  return variants[0].uri
}

/**
 * Parses variant playlist text to find the single fragmented MP4 URL:
 * Look for #EXT-X-MAP:URI="..." or first non-comment URI line.
 */
export function mediaFileURL(variantText: string, variantUrl: string): string | null {
  const lines = variantText.split(/\r?\n/).map((l) => l.trim())
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const match = line.match(/URI="([^"]+)"/)
      if (match) {
        try {
          return new URL(match[1], variantUrl).toString()
        } catch {
          return null
        }
      }
    }
  }
  for (const line of lines) {
    if (line && !line.startsWith('#')) {
      try {
        return new URL(line, variantUrl).toString()
      } catch {
        return null
      }
    }
  }
  return null
}

/**
 * Resolves the final fragmented MP4 URL from a master playlist URL.
 */
export async function resolveMp4FromMaster(masterUrl: string): Promise<string | null> {
  const masterRes = await fetch(masterUrl)
  if (!masterRes.ok) return null
  const masterText = await masterRes.text()
  const variantUrl = pickVariant(masterText, masterUrl)
  if (!variantUrl) return null

  const variantRes = await fetch(variantUrl)
  if (!variantRes.ok) return null
  const variantText = await variantRes.text()
  return mediaFileURL(variantText, variantUrl)
}
