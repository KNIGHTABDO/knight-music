import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react'
import { ui } from '@/app/uiState'
import { player, useCurrentSong, usePlayer } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { trackGlassPointer } from '../design/GlassFilters'

/** Floating glass capsule (tabViewBottomAccessory). Only shown once something is loaded. */
export function MiniPlayer() {
  const song = useCurrentSong()
  const isPlaying = usePlayer((s) => s.isPlaying)
  const shuffleEnabled = usePlayer((s) => s.shuffleEnabled)
  const repeatMode = usePlayer((s) => s.repeatMode)
  if (!song) return null
  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat
  return (
    <div className="mini-player glass capsule interactive" onPointerMove={trackGlassPointer}>
      <button className="mini-open" onClick={() => ui.openPlayer()} aria-label="Open player">
      <div className="mini-art">
        <Artwork coverArt={song.coverArt} size={44} radius={8} />
      </div>
      <div className="mini-text">
        <div className="one-line mini-title">{song.title}</div>
        <div className="one-line secondary mini-sub">{song.artist}</div>
      </div>
      </button>
      <div className="mini-controls">
        <button className={`mini-btn${shuffleEnabled ? ' on' : ''}`} onClick={() => player.toggleShuffle()} aria-label="Shuffle">
          <Shuffle size={18} />
        </button>
        <button className="mini-btn" onClick={() => player.previous()} aria-label="Previous">
          <SkipBack size={22} fill="currentColor" />
        </button>
        <button className="mini-btn big" onClick={() => player.togglePlayPause()} aria-label={isPlaying ? 'Pause' : 'Play'}>
          {isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
        </button>
        <button className="mini-btn" onClick={() => player.next()} aria-label="Next">
          <SkipForward size={22} fill="currentColor" />
        </button>
        <button className={`mini-btn${repeatMode !== 'off' ? ' on' : ''}`} onClick={() => player.cycleRepeat()} aria-label="Repeat">
          <RepeatIcon size={18} />
        </button>
      </div>
      <MiniProgress />
    </div>
  )
}

/** Isolated so time updates re-render only the bar; scaleX keeps it compositor-only (no layout/paint of the glass). */
function MiniProgress() {
  const fraction = usePlayer((s) => (s.duration ? Math.min(1, s.currentTime / s.duration) : 0))
  return (
    <div className="mini-progress">
      <i style={{ width: '100%', transform: `scaleX(${fraction})`, transformOrigin: 'left' }} />
    </div>
  )
}
