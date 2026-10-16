import { useCallback } from 'react'
import { Play, Shuffle, Heart, MoreHorizontal } from 'lucide-react'
import { router } from '@/app/router'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { setStarred } from '@/core/library/libraryActions'
import { player } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { AlbumTile } from '../design/AlbumTile'
import { Page } from '../design/Page'
import { SectionHeader } from '../design/SectionHeader'
import { SongRow } from '../design/SongRow'
import { openAlbumMenu } from '../design/SongMenu'

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
  const h = Math.floor(m / 60)
  const remM = m % 60
  if (h > 0) return `${h} hr ${remM} min`
  return `${m} min`
}

export function AlbumDetail({ id }: { id: string }) {
  const album = useLiveQuery(() => repo.album(id), ['album'], [id])
  const songs = useLiveQuery(() => repo.albumSongs(id), ['song'], [id]) ?? []
  const playAt = useCallback((index: number) => player.play(songs, index), [songs])
  const moreAlbums =
    useLiveQuery(
      () => (album?.artistId ? repo.artistAlbums(album.artistId) : Promise.resolve([])),
      ['album'],
      [album?.artistId]
    ) ?? []

  if (!album) {
    return (
      <Page>
        <div className="empty-note secondary">Loading album…</div>
      </Page>
    )
  }

  const isStarred = !!album.starred
  const total = songs.reduce((t, s) => t + (s.duration ?? 0), 0)
  const discs = new Set(songs.map((s) => s.discNumber ?? 1)).size > 1
  const otherAlbums = moreAlbums.filter((a) => a.id !== album.id)

  const handleToggleStar = () => {
    void setStarred('album', album.id, !isStarred)
  }

  const footerParts = [
    album.genre,
    album.year ? String(album.year) : undefined,
    songs.length > 0 ? `${songs.length} song${songs.length === 1 ? '' : 's'}` : undefined,
    songs.length > 0 ? formatDuration(total) : undefined
  ].filter(Boolean)

  return (
    <Page>
      <header
        className="detail-head"
        onContextMenu={(e) => openAlbumMenu(e, album)}
      >
        <div className="detail-art">
          <Artwork coverArt={album.coverArt} size={280} radius={12} />
        </div>
        <div className="detail-meta">
          <h1 className="detail-title">{album.name}</h1>
          <button
            className="detail-artist accent"
            onClick={() =>
              album.artistId && router.push({ kind: 'artist', id: album.artistId })
            }
          >
            {album.artist}
          </button>
          <div className="secondary detail-sub">
            {[album.genre, album.year].filter(Boolean).join(' · ')}
          </div>
          <div className="detail-actions">
            <button
              className="glass-button prominent"
              onClick={() => player.play(songs, 0)}
              disabled={!songs.length}
            >
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button
              className="glass-button"
              onClick={() => player.play(songs, 0, true)}
              disabled={!songs.length}
            >
              <Shuffle size={18} /> Shuffle
            </button>
            <button
              className={`glass-button icon${isStarred ? ' tinted' : ''}`}
              onClick={handleToggleStar}
              aria-label={isStarred ? 'Unfavorite' : 'Favorite'}
            >
              <Heart
                size={18}
                fill={isStarred ? 'var(--accent)' : 'none'}
                color={isStarred ? 'var(--accent)' : 'currentColor'}
              />
            </button>
            <button
              className="glass-button icon"
              onClick={(e) => openAlbumMenu(e, album)}
              aria-label="More actions"
            >
              <MoreHorizontal size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="song-list">
        {songs.map((s, i) => (
          <div key={s.id}>
            {discs && (i === 0 || songs[i - 1].discNumber !== s.discNumber) && (
              <div className="disc-header secondary">Disc {s.discNumber ?? 1}</div>
            )}
            <SongRow
              song={s}
              number={s.track ?? i + 1}
              index={i}
              onPlay={playAt}
            />
          </div>
        ))}
      </div>

      {songs.length > 0 && (
        <div className="secondary list-footer" style={{ padding: '24px 10px', fontSize: '13px' }}>
          <div>{footerParts.join(' · ')}</div>
          {album.created && (
            <div style={{ color: 'var(--label-3)', marginTop: '4px' }}>
              Released{' '}
              {new Date(album.created).toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              })}
            </div>
          )}
        </div>
      )}

      {/* More by the artist */}
      {otherAlbums.length > 0 && (
        <section style={{ marginTop: '28px', marginBottom: '24px' }}>
          <SectionHeader title={`More by ${album.artist ?? 'Artist'}`} />
          <div className="carousel-row">
            {otherAlbums.map((other) => (
              <div
                key={other.id}
                onContextMenu={(e) => openAlbumMenu(e, other)}
                style={{ display: 'contents' }}
              >
                <AlbumTile album={other} />
              </div>
            ))}
          </div>
        </section>
      )}
    </Page>
  )
}
