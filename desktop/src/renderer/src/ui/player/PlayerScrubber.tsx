import { useShallow } from 'zustand/react/shallow'
import { useRef, useState } from 'react'
import { player, usePlayer } from '@/core/playback/playerEngine'
import type { Song } from '@/core/api/models'
import { formatTime } from '../design/format'

interface Props {
  song?: Song
}

/**
 * Custom scrubber slider matching Apple Music / Arpeggi on iPad:
 * pointer capture drag, hover-enlarges, seeks on release,
 * formatted elapsed/remaining timestamps and center stream format info.
 */
export function PlayerScrubber({ song }: Props) {
  const { currentTime, duration, source } = usePlayer(
    useShallow((s) => ({ currentTime: s.currentTime, duration: s.duration, source: s.source }))
  )
  const [isDragging, setIsDragging] = useState(false)
  const [scrubFraction, setScrubFraction] = useState(0)
  const trackRef = useRef<HTMLDivElement>(null)

  const displayTime = isDragging ? scrubFraction * duration : currentTime
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0

  const getFraction = (clientX: number): number => {
    if (!trackRef.current) return 0
    const rect = trackRef.current.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setIsDragging(true)
    const frac = getFraction(e.clientX)
    setScrubFraction(frac)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    const frac = getFraction(e.clientX)
    setScrubFraction(frac)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    const frac = getFraction(e.clientX)
    setIsDragging(false)
    player.seek(frac * duration)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const handlePointerCancel = () => {
    setIsDragging(false)
  }

  // Determine center stream format description
  const playerState = usePlayer.getState() as unknown as { streamInfo?: string }
  let centerInfo = playerState.streamInfo
  if (!centerInfo && song) {
    const sourceNames: Record<string, string> = {
      streaming: 'Streaming',
      cached: 'Cached',
      downloaded: 'Downloaded',
      radio: 'Radio'
    }
    const parts = [
      sourceNames[source] ?? 'Streaming',
      song.suffix ? song.suffix.toUpperCase() : null,
      song.bitRate ? `${song.bitRate} kbps` : null
    ].filter(Boolean)
    centerInfo = parts.join(' • ')
  }

  const remaining = Math.max(0, duration - displayTime)

  return (
    <div className="player-scrubber-container">
      <div
        ref={trackRef}
        className={`scrubber-track-hit${isDragging ? ' dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        role="slider"
        aria-label="Playback scrubber"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={displayTime}
      >
        <div className="scrubber-track-bar">
          <div className="scrubber-fill-bar" style={{ width: `${progressPercent}%` }} />
        </div>
      </div>

      <div className="scrubber-labels">
        <span>{formatTime(displayTime)}</span>
        {centerInfo && <span className="scrubber-stream-info one-line">{centerInfo}</span>}
        <span>{duration > 0 ? `-${formatTime(remaining)}` : '--:--'}</span>
      </div>
    </div>
  )
}
