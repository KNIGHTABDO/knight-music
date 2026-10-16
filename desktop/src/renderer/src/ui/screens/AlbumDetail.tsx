import { Play, Shuffle } from 'lucide-react'
import { router } from '@/app/router'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { player } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { formatTime } from '../design/format'
import { Page } from '../design/Page'
import { SongRow } from '../design/SongRow'

export function AlbumDetail({ id }: { id: string }) {
  const album = useLiveQuery(() => repo.album(id), ['album'], [id])
  const songs = useLiveQuery(() => repo.albumSongs(id), ['song'], [id]) ?? []
  if (!album) return <Page>{null}</Page>
  const total = songs.reduce((t, s) => t + (s.duration ?? 0), 0)
  const discs = new Set(songs.map((s) => s.discNumber ?? 1)).size > 1
  return (
    <Page>
      <header className="detail-head">
        <div className="detail-art">
          <Artwork coverArt={album.coverArt} size={280} radius={12} />
        </div>
        <div className="detail-meta">
          <h1 className="detail-title">{album.name}</h1>
          <button className="detail-artist accent" onClick={() => album.artistId && router.push({ kind: 'artist', id: album.artistId })}>
            {album.artist}
          </button>
          <div className="secondary detail-sub">{[album.genre, album.year].filter(Boolean).join(' · ')}</div>
          <div className="detail-actions">
            <button className="glass-button tinted" onClick={() => player.play(songs, 0)} disabled={!songs.length}>
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button className="glass-button tinted" onClick={() => player.play(songs, 0, true)} disabled={!songs.length}>
              <Shuffle size={18} /> Shuffle
            </button>
          </div>
        </div>
      </header>
      <div className="song-list">
        {songs.map((s, i) => (
          <div key={s.id}>
            {discs && (i === 0 || songs[i - 1].discNumber !== s.discNumber) && <div className="disc-header secondary">Disc {s.discNumber ?? 1}</div>}
            <SongRow song={s} number={s.track ?? i + 1} index={i} onPlay={(at) => player.play(songs, at)} />
          </div>
        ))}
      </div>
      {songs.length > 0 && (
        <p className="secondary list-footer">
          {songs.length} songs, {formatTime(total)}
        </p>
      )}
    </Page>
  )
}
