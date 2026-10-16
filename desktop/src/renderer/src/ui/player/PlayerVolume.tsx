import { useRef, useState } from 'react'
import { Volume, Volume1, Volume2, VolumeX } from 'lucide-react'
import { player, usePlayer } from '@/core/playback/playerEngine'

/**
 * Volume slider row with flanking speaker icons bound to player.setVolume.
 */
export function PlayerVolume() {
  const volume = usePlayer((s) => s.volume)
  const [isDragging, setIsDragging] = useState(false)
  const trackRef = useRef<HTMLDivElement>(null)
  const lastNonZeroVolume = useRef(volume > 0 ? volume : 0.8)

  if (volume > 0) {
    lastNonZeroVolume.current = volume
  }

  const getFraction = (clientX: number): number => {
    if (!trackRef.current) return 0
    const rect = trackRef.current.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setIsDragging(true)
    const frac = getFraction(e.clientX)
    player.setVolume(frac)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    const frac = getFraction(e.clientX)
    player.setVolume(frac)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    setIsDragging(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const handlePointerCancel = () => {
    setIsDragging(false)
  }

  const toggleMute = () => {
    if (volume > 0) {
      player.setVolume(0)
    } else {
      player.setVolume(lastNonZeroVolume.current)
    }
  }

  const setMax = () => {
    player.setVolume(1)
  }

  const LeftIcon = volume === 0 ? VolumeX : volume < 0.4 ? Volume : Volume1

  return (
    <div className="player-volume-row">
      <button
        type="button"
        className="volume-speaker-btn"
        onClick={toggleMute}
        aria-label={volume === 0 ? 'Unmute' : 'Mute'}
      >
        <LeftIcon size={16} />
      </button>

      <div
        ref={trackRef}
        className={`volume-slider-wrap${isDragging ? ' dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        role="slider"
        aria-label="Volume slider"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={volume}
      >
        <div className="volume-track-bar">
          <div className="volume-fill-bar" style={{ width: `${Math.round(volume * 100)}%` }} />
        </div>
      </div>

      <button
        type="button"
        className="volume-speaker-btn"
        onClick={setMax}
        aria-label="Max volume"
      >
        <Volume2 size={16} />
      </button>
    </div>
  )
}
