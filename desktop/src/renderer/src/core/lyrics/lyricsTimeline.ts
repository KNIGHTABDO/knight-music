import type { StructuredLyrics } from '../api/models'

export interface IdentifiedLyricLine {
  id: number
  line: { start?: number; value: string }
}

/**
 * Timeline calculations and binary search for synchronized lyrics,
 * ported from KnightMusic/UI/Player/LyricsTimeline.swift.
 */
export const LyricsTimeline = {
  /**
   * Binary search for the active lyric line index given current playback time in ms.
   * Returns null if playback time is before the first timed line,
   * or the last line index if past the end.
   */
  activeLineIndex(timeMs: number, startTimes: number[]): number | null {
    if (startTimes.length === 0 || timeMs < startTimes[0]) return null
    if (timeMs >= startTimes[startTimes.length - 1]) return startTimes.length - 1

    let low = 0
    let high = startTimes.length - 1
    let result = 0

    while (low <= high) {
      const mid = Math.floor(low + (high - low) / 2)
      if (startTimes[mid] <= timeMs) {
        result = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    return result
  },

  /**
   * Precomputes an array of start times (in ms) adjusted for effective offset (ms).
   */
  lineStartTimes(lyrics: StructuredLyrics, effectiveOffsetMs = 0): number[] {
    let lastStart = 0
    return lyrics.line.map((line) => {
      const start = line.start ?? lastStart
      lastStart = Math.max(lastStart, start)
      return start - effectiveOffsetMs
    })
  },

  /**
   * Precomputes lines with stable numeric identities.
   */
  identifiedLines(lyrics: StructuredLyrics): IdentifiedLyricLine[] {
    return lyrics.line.map((line, index) => ({
      id: index,
      line
    }))
  }
}
