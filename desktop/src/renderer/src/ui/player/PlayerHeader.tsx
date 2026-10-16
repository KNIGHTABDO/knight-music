import { Heart, MoreHorizontal, Star } from 'lucide-react'
import { useApp } from '@/app/appModel'
import { router } from '@/app/router'
import { ui } from '@/app/uiState'
import { db } from '@/core/library/db'
import { usePlayer } from '@/core/playback/playerEngine'
import { useSettings } from '@/core/support/settings'
import { errorMessage, toast } from '@/core/support/toasts'
import type { Song } from '@/core/api/models'
import { openSongMenu } from '../design/SongMenu'

interface Props {
  song: Song
  index: number
}

/**
 * Track info header with title, artist link, optimistic favorite heart,
 * 5-star rating, and song actions (•••) menu.
 */
export function PlayerHeader({ song, index }: Props) {
  const client = useApp((s) => s.client)
  const showRatings = useSettings((s) => s.showRatings)
  const isStarred = Boolean(song.starred)
  const userRating = song.userRating ?? 0

  const handleArtistClick = () => {
    if (song.artistId) {
      router.open('artists', { kind: 'artist', id: song.artistId })
      ui.closePlayer()
    }
  }

  const toggleStar = async () => {
    const nextStarred = isStarred ? null : new Date().toISOString()
    const { queue, originalQueue } = usePlayer.getState()
    const prevQueue = queue
    const prevOriginal = originalQueue

    usePlayer.setState({
      queue: queue.map((s) => (s.id === song.id ? { ...s, starred: nextStarred } : s)),
      originalQueue: originalQueue.map((s) => (s.id === song.id ? { ...s, starred: nextStarred } : s))
    })

    void db.write(
      [{ sql: 'UPDATE song SET starred = ? WHERE id = ?', params: [nextStarred, song.id] }],
      ['song']
    )

    if (client) {
      try {
        if (isStarred) {
          await client.unstar({ id: song.id })
        } else {
          await client.star({ id: song.id })
        }
      } catch (e) {
        usePlayer.setState({ queue: prevQueue, originalQueue: prevOriginal })
        void db.write(
          [{ sql: 'UPDATE song SET starred = ? WHERE id = ?', params: [song.starred ?? null, song.id] }],
          ['song']
        )
        toast(`Favorite failed: ${errorMessage(e)}`, 'error')
      }
    }
  }

  const handleRatingClick = async (starValue: number) => {
    const nextRating = userRating === starValue ? 0 : starValue
    const { queue, originalQueue } = usePlayer.getState()
    const prevQueue = queue
    const prevOriginal = originalQueue

    usePlayer.setState({
      queue: queue.map((s) => (s.id === song.id ? { ...s, userRating: nextRating } : s)),
      originalQueue: originalQueue.map((s) => (s.id === song.id ? { ...s, userRating: nextRating } : s))
    })

    void db.write(
      [{ sql: 'UPDATE song SET userRating = ? WHERE id = ?', params: [nextRating, song.id] }],
      ['song']
    )

    if (client) {
      try {
        await client.setRating(song.id, nextRating)
      } catch (e) {
        usePlayer.setState({ queue: prevQueue, originalQueue: prevOriginal })
        void db.write(
          [{ sql: 'UPDATE song SET userRating = ? WHERE id = ?', params: [song.userRating ?? 0, song.id] }],
          ['song']
        )
        toast(`Rating failed: ${errorMessage(e)}`, 'error')
      }
    }
  }

  return (
    <div className="player-track-info-row">
      <div className="player-text-group">
        <div className="player-song-title one-line" title={song.title}>
          {song.title}
        </div>
        {song.artist && (
          <button
            type="button"
            className="player-artist-btn one-line"
            onClick={handleArtistClick}
            title={song.artist}
          >
            {song.artist}
          </button>
        )}
      </div>

      <div className="player-actions-cluster">
        {/* Heart star/unstar */}
        <button
          type="button"
          className={`action-btn${isStarred ? ' starred' : ''}`}
          onClick={toggleStar}
          aria-label={isStarred ? 'Unfavorite' : 'Favorite'}
        >
          <Heart size={20} fill={isStarred ? 'currentColor' : 'none'} strokeWidth={1.75} />
        </button>

        {/* 5-Star Rating (when enabled in settings) */}
        {showRatings && (
          <div className="rating-stars-row" role="group" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((val) => {
              const active = userRating >= val
              return (
                <button
                  key={val}
                  type="button"
                  className={`star-btn${active ? ' active' : ''}`}
                  onClick={() => handleRatingClick(val)}
                  aria-label={`${val} Star`}
                >
                  <Star size={16} fill={active ? 'currentColor' : 'none'} strokeWidth={1.5} />
                </button>
              )
            })}
          </div>
        )}

        {/* ••• Song Actions Menu */}
        <button
          type="button"
          className="action-btn"
          onClick={(e) => openSongMenu(e, song, { queueIndex: index })}
          aria-label="Song actions"
        >
          <MoreHorizontal size={20} />
        </button>
      </div>
    </div>
  )
}
