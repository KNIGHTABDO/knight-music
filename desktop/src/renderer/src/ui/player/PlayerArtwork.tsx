import { useAnimatedArtwork } from '@/core/artwork/animatedArtwork'
import { usePlayer } from '@/core/playback/playerEngine'
import type { Song } from '@/core/api/models'
import { AnimatedArtworkView } from '../design/AnimatedArtwork'
import { Artwork } from '../design/Artwork'

interface Props {
  song?: Song
}

/**
 * Large artwork card with soft shadow, spring scaling on play/pause,
 * and animated artwork video when available.
 */
export function PlayerArtwork({ song }: Props) {
  const isPlaying = usePlayer((s) => s.isPlaying)
  const animated = useAnimatedArtwork(song)

  return (
    <div className={`player-artwork-card${isPlaying ? '' : ' paused'}`}>
      {animated?.square ? (
        <AnimatedArtworkView src={animated.square} className="player-artwork-video" />
      ) : (
        <Artwork coverArt={song?.coverArt} size={600} radius={14} />
      )}
    </div>
  )
}
