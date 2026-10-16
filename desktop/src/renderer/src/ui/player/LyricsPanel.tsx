import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { fetchLyrics } from '@/core/lyrics/lyrics'
import { lyricsOffsetStore, useLyricsOffsetStore } from '@/core/lyrics/lyricsOffsetStore'
import { LyricsTimeline } from '@/core/lyrics/lyricsTimeline'
import { player, usePlayer } from '@/core/playback/playerEngine'
import type { Song, StructuredLyrics } from '@/core/api/models'

interface Props {
  song: Song
}

/**
 * Lyrics viewer panel (port of LyricsView.swift):
 * Fetches structured or fallback lyrics, caches in SQLite,
 * provides synced lyrics auto-scrolling to center with ±0.5s timing offset controls.
 */
export function LyricsPanel({ song }: Props) {
  const currentTime = usePlayer((s) => s.currentTime)
  const [lyricsList, setLyricsList] = useState<StructuredLyrics[]>([])
  const [loading, setLoading] = useState(true)

  const userOffset = useLyricsOffsetStore((s) => s.offsets[song.id] ?? 0)

  const isUserScrollingRef = useRef(false)
  const scrollTimeoutRef = useRef<number | null>(null)
  const scrollBoxRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    let active = true
    setLoading(true)

    void fetchLyrics(song).then((res) => {
      if (active) {
        setLyricsList(res)
        setLoading(false)
      }
    })

    return () => {
      active = false
    }
  }, [song.id])

  // Select first synced lyrics with lines, or fallback to first lyrics with lines
  const selectedLyrics: StructuredLyrics | undefined =
    lyricsList.find((l) => l.synced && l.line.length > 0) ??
    lyricsList.find((l) => l.line.length > 0)

  const isSynced = Boolean(selectedLyrics?.synced)
  const lines = selectedLyrics?.line ?? []

  // Precompute start times with user offset
  const effectiveOffsetMs = lyricsOffsetStore.effectiveOffset(selectedLyrics?.offset, song.id)
  const startTimes = isSynced && selectedLyrics
    ? LyricsTimeline.lineStartTimes(selectedLyrics, effectiveOffsetMs)
    : []

  const currentPlaybackMs = Math.round(currentTime * 1000)
  const activeIndex = isSynced
    ? LyricsTimeline.activeLineIndex(currentPlaybackMs, startTimes)
    : null

  // Auto-scroll active line to center
  useEffect(() => {
    if (!isSynced || activeIndex === null || isUserScrollingRef.current) return
    const el = lineRefs.current[activeIndex]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [activeIndex, isSynced])

  const handleUserScroll = () => {
    isUserScrollingRef.current = true
    if (scrollTimeoutRef.current) {
      window.clearTimeout(scrollTimeoutRef.current)
    }
    // Resume auto-scroll after 3 seconds of user inactivity
    scrollTimeoutRef.current = window.setTimeout(() => {
      isUserScrollingRef.current = false
    }, 3000)
  }

  const handleLineClick = (startMs?: number) => {
    if (startMs !== undefined) {
      player.seek(startMs / 1000)
    }
  }

  return (
    <div className="player-side-panel glass strong" role="region" aria-label="Lyrics">
      {/* Offset Controls for synced lyrics */}
      {isSynced && (
        <div className="lyrics-offset-toolbar">
          <span className="lyrics-offset-label">
            {lyricsOffsetStore.formatOffset(userOffset)}
          </span>
          <button
            type="button"
            className="lyrics-offset-btn"
            onClick={() => lyricsOffsetStore.adjustOffset(song.id, -500)}
            title="Lyrics appear 0.5s earlier"
          >
            −0.5s
          </button>
          <button
            type="button"
            className="lyrics-offset-btn"
            onClick={() => lyricsOffsetStore.adjustOffset(song.id, 500)}
            title="Lyrics appear 0.5s later"
          >
            +0.5s
          </button>
          {userOffset !== 0 && (
            <button
              type="button"
              className="lyrics-offset-btn"
              onClick={() => lyricsOffsetStore.resetOffset(song.id)}
              title="Reset offset to 0"
            >
              Reset
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="lyrics-empty-state">
          <Loader2 size={32} className="spin" style={{ opacity: 0.6 }} />
        </div>
      ) : !selectedLyrics || lines.length === 0 ? (
        <div className="lyrics-empty-state">No lyrics available</div>
      ) : isSynced ? (
        <div ref={scrollBoxRef} className="lyrics-scroll-box" onScroll={handleUserScroll}>
          {lines.map((l, index) => {
            const isActive = index === activeIndex
            const isPast = activeIndex !== null && index < activeIndex
            const text = l.value.trim() || ' '

            return (
              <button
                key={index}
                ref={(node) => {
                  lineRefs.current[index] = node
                }}
                type="button"
                className={`lyric-line-btn${isActive ? ' active' : ''}`}
                style={{
                  opacity: isActive ? 1 : isPast ? 0.35 : 0.45,
                  cursor: l.start !== undefined ? 'pointer' : 'default'
                }}
                onClick={() => handleLineClick(l.start)}
              >
                {text}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="lyrics-scroll-box">
          {lines.map((l, index) => (
            <div
              key={index}
              style={{
                fontSize: 20,
                lineHeight: 1.6,
                color: 'rgba(255, 255, 255, 0.85)',
                fontWeight: 500
              }}
            >
              {l.value || <br />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
