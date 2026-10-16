import { useShallow } from 'zustand/react/shallow'
import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react'
import { player, usePlayer } from '@/core/playback/playerEngine'

/**
 * Transport controls (shuffle, previous, play/pause, next, repeat),
 * with active accent styling and tactile spring feedback.
 */
export function PlayerTransport() {
  const { isPlaying, shuffleEnabled, repeatMode } = usePlayer(
    useShallow((s) => ({ isPlaying: s.isPlaying, shuffleEnabled: s.shuffleEnabled, repeatMode: s.repeatMode }))
  )

  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat

  return (
    <div className="player-transport-row">
      {/* Shuffle */}
      <button
        type="button"
        className={`transport-btn${shuffleEnabled ? ' active' : ''}`}
        onClick={() => player.toggleShuffle()}
        aria-label="Shuffle"
      >
        <Shuffle size={20} />
      </button>

      {/* Previous */}
      <button
        type="button"
        className="transport-btn"
        onClick={() => player.previous()}
        aria-label="Previous track"
      >
        <SkipBack size={26} fill="currentColor" />
      </button>

      {/* Play / Pause */}
      <button
        type="button"
        className="transport-btn transport-play-btn"
        onClick={() => player.togglePlayPause()}
        aria-label={isPlaying ? 'Pause' : 'Play'}
      >
        {isPlaying ? <Pause size={38} fill="currentColor" /> : <Play size={38} fill="currentColor" />}
      </button>

      {/* Next */}
      <button
        type="button"
        className="transport-btn"
        onClick={() => player.next()}
        aria-label="Next track"
      >
        <SkipForward size={26} fill="currentColor" />
      </button>

      {/* Repeat */}
      <button
        type="button"
        className={`transport-btn${repeatMode !== 'off' ? ' active' : ''}`}
        onClick={() => player.cycleRepeat()}
        aria-label={`Repeat: ${repeatMode}`}
      >
        <RepeatIcon size={20} />
      </button>
    </div>
  )
}
