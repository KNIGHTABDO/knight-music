import { Play, Shuffle } from 'lucide-react'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { player } from '@/core/playback/playerEngine'
import { errorMessage, toast } from '@/core/support/toasts'
import { Artwork } from '../design/Artwork'
import { Page } from '../design/Page'
import { AlbumGrid } from './AlbumGrid'

export function ArtistDetail({ id }: { id: string }) {
  const artist = useLiveQuery(() => repo.artist(id), ['artist'], [id])
  const albums = useLiveQuery(() => repo.artistAlbums(id), ['album'], [id]) ?? []
  const playAll = async (shuffle: boolean) => {
    try {
      const songs = (await Promise.all(albums.map((a) => repo.albumSongs(a.id)))).flat()
      player.play(songs, 0, shuffle)
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
  if (!artist) return <Page>{null}</Page>
  return (
    <Page>
      <header className="detail-head">
        <div className="detail-art round">
          <Artwork coverArt={artist.coverArt} size={220} round />
        </div>
        <div className="detail-meta">
          <h1 className="detail-title">{artist.name}</h1>
          <div className="secondary detail-sub">{albums.length} albums</div>
          <div className="detail-actions">
            <button className="glass-button tinted" onClick={() => void playAll(false)} disabled={!albums.length}>
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button className="glass-button tinted" onClick={() => void playAll(true)} disabled={!albums.length}>
              <Shuffle size={18} /> Shuffle
            </button>
          </div>
        </div>
      </header>
      <h2 className="section-title section-pad">Albums</h2>
      <AlbumGrid albums={albums} />
    </Page>
  )
}
