import { useEffect, useRef, useState } from 'react'
import { Check, Info, Loader2, SlidersHorizontal, X } from 'lucide-react'
import type { Song, StructuredLyrics } from '@/core/api/models'
import { fetchLyrics } from '@/core/lyrics/lyrics'
import { lyricsOffsetStore, useLyricsOffsetStore } from '@/core/lyrics/lyricsOffsetStore'
import { LyricsTimeline } from '@/core/lyrics/lyricsTimeline'
import { player, usePlayer } from '@/core/playback/playerEngine'
import { toast } from '@/core/support/toasts'
import { trackGlassPointer } from '../design/GlassFilters'
import './lyrics.css'

interface Props {
  song: Song
}

/**
 * Lyrics viewer panel (port of LyricsView.swift + LyricsTimeline.swift + LyricsOffsetStore.swift).
 */
export function LyricsPanel({ song }: Props) {
  const currentTime = usePlayer((s) => s.currentTime)
  const [lyricsList, setLyricsList] = useState<StructuredLyrics[]>([])
  const [loading, setLoading] = useState(true)

  const [isSyncMode, setIsSyncMode] = useState(false)
  const [syncedLineIndex, setSyncedLineIndex] = useState<number | null>(null)
  const [showSyncedToast, setShowSyncedToast] = useState(false)

  const userOffset = useLyricsOffsetStore((s) => s.offsets[song.id] ?? 0)

  const isUserScrollingRef = useRef(false)
  const scrollTimeoutRef = useRef<number | null>(null)
  const scrollBoxRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    let active = true
    setLoading(true)
    setIsSyncMode(false)
    setShowSyncedToast(false)
    setSyncedLineIndex(null)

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

  // Precompute start times with effective user offset
  const effectiveOffsetMs = lyricsOffsetStore.effectiveOffset(selectedLyrics?.offset, song.id)
  const startTimes = isSynced && selectedLyrics
    ? LyricsTimeline.lineStartTimes(selectedLyrics, effectiveOffsetMs)
    : []

  const currentPlaybackMs = Math.round(currentTime * 1000)
  const activeIndex = isSynced
    ? LyricsTimeline.activeLineIndex(currentPlaybackMs, startTimes)
    : null

  // Function to smooth scroll active line to 1/3 viewport height
  const scrollToActiveLine = () => {
    if (!isSynced || activeIndex === null) return
    const container = scrollBoxRef.current
    const lineEl = lineRefs.current[activeIndex]
    if (!container || !lineEl) return

    const containerRect = container.getBoundingClientRect()
    const lineRect = lineEl.getBoundingClientRect()
    const relativeLineTop = lineRect.top - containerRect.top + container.scrollTop
    const targetTop = Math.max(
      0,
      relativeLineTop - container.clientHeight / 3 + lineEl.clientHeight / 2
    )

    container.scrollTo({ top: targetTop, behavior: 'smooth' })
  }

  // Auto-scroll active line to 1/3 height
  useEffect(() => {
    if (!isSynced || activeIndex === null || isUserScrollingRef.current) return
    scrollToActiveLine()
  }, [activeIndex, isSynced])

  // Hide inline "Synced" badge after ~1.5s
  useEffect(() => {
    if (!showSyncedToast) return
    const t = window.setTimeout(() => {
      setShowSyncedToast(false)
      setSyncedLineIndex(null)
    }, 1500)
    return () => window.clearTimeout(t)
  }, [showSyncedToast])

  const handleUserInteraction = () => {
    isUserScrollingRef.current = true
    if (scrollTimeoutRef.current) {
      window.clearTimeout(scrollTimeoutRef.current)
    }
    // Resume auto-scroll after 3 seconds of user inactivity
    scrollTimeoutRef.current = window.setTimeout(() => {
      isUserScrollingRef.current = false
      scrollToActiveLine()
    }, 3000)
  }

  const handleLineClick = (index: number, lineStart?: number) => {
    if (lineStart === undefined) return

    if (isSyncMode) {
      // Tap-to-sync: sets offset = line.start - currentPlaybackMs - serverOffset
      const serverOffset = selectedLyrics?.offset ?? 0
      const newOffset = lineStart - currentPlaybackMs - serverOffset
      lyricsOffsetStore.setOffset(song.id, newOffset)

      setSyncedLineIndex(index)
      setShowSyncedToast(true)
      toast('Lyrics synced')

      setIsSyncMode(false)
      isUserScrollingRef.current = false
      if (scrollTimeoutRef.current) {
        window.clearTimeout(scrollTimeoutRef.current)
      }

      window.setTimeout(() => {
        scrollToActiveLine()
      }, 50)
    } else {
      // Outside sync mode, tapping a line seeks
      const seekSec = Math.max(0, (lineStart - effectiveOffsetMs) / 1000)
      player.seek(seekSec)
    }
  }

  return (
    <div
      className={`player-side-panel glass strong lyrics-container${isSyncMode ? ' lyrics-mode-sync' : ''}`}
      role="region"
      aria-label="Lyrics"
    >
      {/* Top capsule sync badge / button for synced lyrics */}
      {isSynced && !loading && lines.length > 0 && (
        <div className="lyrics-sync-top">
          <button
            type="button"
            className={`lyrics-sync-badge-btn glass capsule interactive${isSyncMode ? ' active' : ''}${userOffset !== 0 ? ' has-offset' : ''}`}
            onPointerMove={trackGlassPointer}
            onClick={() => setIsSyncMode(!isSyncMode)}
            title="Adjust lyrics timing"
          >
            <SlidersHorizontal size={13} strokeWidth={2.2} />
            <span>{userOffset !== 0 ? lyricsOffsetStore.formatOffset(userOffset) : 'Sync'}</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="lyrics-empty-state">
          <Loader2 size={32} className="spin" style={{ opacity: 0.6 }} />
        </div>
      ) : !selectedLyrics || lines.length === 0 ? (
        <div className="lyrics-empty-state">No lyrics available</div>
      ) : isSynced ? (
        <div
          ref={scrollBoxRef}
          className="lyrics-scroll-box"
          onWheel={handleUserInteraction}
          onPointerDown={handleUserInteraction}
          onTouchMove={handleUserInteraction}
          style={{
            paddingTop: '25vh',
            paddingBottom: '50vh'
          }}
        >
          {lines.map((l, index) => {
            const isActive = index === activeIndex
            const distance = activeIndex !== null ? Math.abs(index - activeIndex) : 999

            // Blur calculation matching Swift: distance > 2 ? min(distance - 2, 2) : 0 px
            // Applied only within +/-8 lines of active line
            let blurRadius = 0
            if (distance <= 8 && distance > 2) {
              blurRadius = Math.min(distance - 2, 2)
            }

            const opacity = isActive ? 1 : 0.45
            const text = l.value.trim() || ' '

            return (
              <button
                key={index}
                ref={(node) => {
                  lineRefs.current[index] = node
                }}
                type="button"
                className={`lyric-line-btn lyrics-line-row${isActive ? ' active' : ''}`}
                style={{
                  opacity,
                  filter: blurRadius > 0 ? `blur(${blurRadius}px)` : 'none',
                  cursor: isSyncMode || l.start !== undefined ? 'pointer' : 'default'
                }}
                onClick={() => handleLineClick(index, l.start)}
              >
                <span className="lyrics-line-text">{text}</span>
                {syncedLineIndex === index && showSyncedToast && (
                  <span className="lyrics-synced-badge">
                    <Check size={11} strokeWidth={3} /> Synced
                  </span>
                )}
              </button>
            )
          })}
        </div>
      ) : (
        /* Plain (unsynced) lyrics: no adjuster, no blur, normal scrolling */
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

      {/* Floating bottom sync adjuster panel */}
      {isSynced && isSyncMode && (
        <div className="lyrics-sync-bottom-panel">
          <div className="lyrics-sync-hint glass capsule">
            <Info size={13} className="lyrics-sync-hint-accent" />
            <span>Lyrics early? tap +</span>
            <span className="lyrics-sync-hint-dot">•</span>
            <span className="lyrics-sync-hint-sub">Tap line to sync</span>
          </div>

          <div
            className="lyrics-sync-controls-capsule glass capsule interactive"
            onPointerMove={trackGlassPointer}
          >
            <button
              type="button"
              className="lyrics-sync-btn"
              onClick={() => lyricsOffsetStore.adjustOffset(song.id, -500)}
              title="Appear 0.5s earlier"
            >
              −0.5s
            </button>
            <button
              type="button"
              className="lyrics-sync-btn"
              onClick={() => lyricsOffsetStore.adjustOffset(song.id, -100)}
              title="Appear 0.1s earlier"
            >
              −0.1s
            </button>

            <span
              className={`lyrics-sync-offset-display${userOffset === 0 ? ' in-sync' : ''}`}
            >
              {lyricsOffsetStore.formatOffset(userOffset)}
            </span>

            <button
              type="button"
              className="lyrics-sync-btn"
              onClick={() => lyricsOffsetStore.adjustOffset(song.id, 100)}
              title="Appear 0.1s later"
            >
              +0.1s
            </button>
            <button
              type="button"
              className="lyrics-sync-btn"
              onClick={() => lyricsOffsetStore.adjustOffset(song.id, 500)}
              title="Appear 0.5s later"
            >
              +0.5s
            </button>

            <div className="lyrics-sync-divider" />

            <button
              type="button"
              className="lyrics-sync-btn"
              onClick={() => lyricsOffsetStore.resetOffset(song.id)}
              disabled={userOffset === 0}
              title="Reset offset to 0"
            >
              Reset
            </button>

            <button
              type="button"
              className="lyrics-sync-close"
              onClick={() => setIsSyncMode(false)}
              aria-label="Close sync adjuster"
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
