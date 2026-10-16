import { memo } from 'react'
import { router } from '@/app/router'
import type { Playlist } from '@/core/api/models'
import { Artwork } from './Artwork'
import '@/styles/collections.css'

interface Props {
  playlist: Playlist
  size?: number
  onContextMenu?: (e: React.MouseEvent, playlist: Playlist) => void
}

export const PlaylistTile = memo(function PlaylistTile({ playlist, size = 180, onContextMenu }: Props) {
  const songsCount = playlist.songCount ?? 0
  const countLabel = songsCount === 1 ? '1 song' : `${songsCount} songs`

  return (
    <button
      className="playlist-tile"
      onClick={() => router.push({ kind: 'playlist', id: playlist.id })}
      onContextMenu={(e) => {
        if (onContextMenu) {
          e.preventDefault()
          onContextMenu(e, playlist)
        }
      }}
    >
      <div className="playlist-tile-art">
        <Artwork coverArt={playlist.coverArt} size={size} />
      </div>
      <div className="playlist-tile-title one-line">{playlist.name}</div>
      <div className="playlist-tile-sub one-line secondary">{countLabel}</div>
    </button>
  )
})
