import { useApp } from '@/app/appModel'
import { useUI } from '@/app/uiState'
import { useAnimatedArtwork } from '@/core/artwork/animatedArtwork'
import { usePalette } from '@/core/artwork/palette'
import type { Song } from '@/core/api/models'
import { AnimatedArtworkView } from '../design/AnimatedArtwork'

interface Props {
  song?: Song
}

/**
 * Animated blurred gradient background (port of PlayerBackgroundView.swift):
 * 1. Animated artwork video full-bleed if available.
 * 2. Animated multi-gradient from usePalette(song.coverArt).
 * 3. Fallback to a heavily blurred, darkened, scaled copy of the cover image.
 */
export function PlayerBackground({ song }: Props) {
  const client = useApp((s) => s.client)
  const playerPanel = useUI((s) => s.playerPanel)
  const animated = useAnimatedArtwork(song)
  const palette = usePalette(song?.coverArt)

  const coverSrc = song?.coverArt && client ? client.coverArtURL(song.coverArt, 300) : undefined
  const videoSrc = animated?.tall ?? animated?.square

  return (
    <div className="player-background">
      {videoSrc ? (
        <AnimatedArtworkView src={videoSrc} className="player-bg-video" />
      ) : palette && palette.colors && palette.colors.length > 0 ? (
        <div className="player-bg-mesh">
          <div
            className="player-bg-mesh-radial"
            style={{
              background: `radial-gradient(circle at 35% 25%, ${palette.colors[0]} 0%, transparent 65%),
                           radial-gradient(circle at 75% 65%, ${palette.colors[1] ?? palette.colors[0]} 0%, transparent 60%),
                           radial-gradient(circle at 25% 85%, ${palette.colors[2] ?? palette.colors[0]} 0%, transparent 55%),
                           #000`
            }}
          />
        </div>
      ) : coverSrc ? (
        <img src={coverSrc} alt="" className="player-bg-fallback-img" draggable={false} />
      ) : (
        <div style={{ position: 'absolute', inset: 0, background: '#0c0c0e' }} />
      )}

      {/* Dark gradient for controls legibility */}
      <div className="player-bg-veil" />

      {/* Dark blur veil when Queue or Lyrics panel is open */}
      {playerPanel !== 'none' && <div className="player-bg-panel-veil" />}
    </div>
  )
}
