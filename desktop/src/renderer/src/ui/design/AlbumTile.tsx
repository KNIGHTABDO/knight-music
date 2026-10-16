import { memo } from 'react'
import { router } from '@/app/router'
import type { Album } from '@/core/api/models'
import { Artwork } from './Artwork'

export const AlbumTile = memo(function AlbumTile({ album, size = 180 }: { album: Album; size?: number }) {
  return (
    <button className="album-tile" onClick={() => router.push({ kind: 'album', id: album.id })}>
      <Artwork coverArt={album.coverArt} size={size} />
      <div className="tile-title one-line">{album.name}</div>
      <div className="tile-sub one-line secondary">{album.artist}</div>
    </button>
  )
})
