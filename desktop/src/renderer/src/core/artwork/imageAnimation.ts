/**
 * Detects if a WebP byte buffer has animation (RIFF/WEBP with ANIM chunk or VP8X animation flag).
 */
export function isAnimatedWebP(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false
  // Check RIFF header at offset 0..3: 0x52, 0x49, 0x46, 0x46
  if (bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46) return false
  // Check WEBP at offset 8..11: 0x57, 0x45, 0x42, 0x50
  if (bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50) return false

  let pos = 12
  while (pos + 8 <= bytes.length) {
    const c0 = bytes[pos]
    const c1 = bytes[pos + 1]
    const c2 = bytes[pos + 2]
    const c3 = bytes[pos + 3]
    const size = (bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24)) >>> 0

    // 'ANIM': 0x41, 0x4E, 0x49, 0x4D
    if (c0 === 0x41 && c1 === 0x4e && c2 === 0x49 && c3 === 0x4d) {
      return true
    }
    // 'VP8X': 0x56, 0x50, 0x38, 0x58
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58 && pos + 8 < bytes.length) {
      // Bit 1 (0x02) of flags indicates animation
      if ((bytes[pos + 8] & 0x02) !== 0) return true
    }

    pos += 8 + size + (size & 1)
  }
  return false
}

/**
 * Detects if a GIF byte buffer has > 1 frame.
 */
export function isAnimatedGIF(bytes: Uint8Array): boolean {
  if (bytes.length < 13) return false
  const sig = String.fromCharCode(...bytes.subarray(0, 6))
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return false

  const hasGCT = (bytes[10] & 0x80) !== 0
  const gctSize = hasGCT ? 3 * (1 << ((bytes[10] & 0x07) + 1)) : 0
  let pos = 13 + gctSize
  let frameCount = 0

  while (pos < bytes.length) {
    const block = bytes[pos++]
    if (block === 0x3b) break // Trailer (end of GIF)
    if (block === 0x21) {
      // Extension block
      pos++ // skip label
      while (pos < bytes.length) {
        const subLen = bytes[pos++]
        if (subLen === 0) break
        pos += subLen
      }
    } else if (block === 0x2c) {
      // Image descriptor
      frameCount++
      if (frameCount > 1) return true
      if (pos + 9 > bytes.length) break
      const packed = bytes[pos + 8]
      pos += 9
      if (packed & 0x80) {
        // Local color table
        const lctSize = 3 * (1 << ((packed & 0x07) + 1))
        pos += lctSize
      }
      pos++ // LZW minimum code size
      while (pos < bytes.length) {
        const subLen = bytes[pos++]
        if (subLen === 0) break
        pos += subLen
      }
    } else {
      break
    }
  }

  return frameCount > 1
}

/**
 * Checks if raw image bytes are an animated WebP or animated GIF.
 */
export function isAnimatedImage(bytes: Uint8Array): boolean {
  return isAnimatedWebP(bytes) || isAnimatedGIF(bytes)
}
