import { useState, useEffect } from 'react'
import { Play, Shuffle, Heart } from 'lucide-react'
import { router } from '@/app/router'
import type { Artist, ArtistInfo } from '@/core/api/models'
import { useLiveQuery } from '@/core/library/db'
import {
  artistQueries,
  stripHtml,
  useArtistImage
} from '@/core/library/artistQueries'
import { setStarred } from '@/core/library/libraryActions'
import { player } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { AlbumTile } from '../design/AlbumTile'
import { Page } from '../design/Page'
import { SectionHeader } from '../design/SectionHeader'
import { SongRow } from '../design/SongRow'
import { openAlbumMenu } from '../design/SongMenu'
import './ArtistDetail.css'

export function ArtistDetail({ id }: { id: string }) {
  const artist = useLiveQuery(() => artistQueries.artist(id), ['artist'], [id])
  const artistCover = useArtistImage(id)
  const albums = useLiveQuery(() => artistQueries.albums(id), ['album'], [id]) ?? []
  const appearsOn = useLiveQuery(() => artistQueries.appearsOn(id), ['song', 'album'], [id]) ?? []
  const topSongs = useLiveQuery(() => artistQueries.topSongs(id, artist?.name), ['topSong', 'song'], [id, artist?.name]) ?? []
  const allSongs = useLiveQuery(() => artistQueries.allSongs(id), ['song', 'album'], [id]) ?? []

  const [artistInfo, setArtistInfo] = useState<ArtistInfo | undefined>(undefined)
  const [similarArtists, setSimilarArtists] = useState<Artist[]>([])
  const [isBioExpanded, setIsBioExpanded] = useState(false)

  useEffect(() => {
    let active = true
    void artistQueries.artistInfo(id).then((info) => {
      if (!active || !info) return
      setArtistInfo(info)
      if (info.similarArtist?.length) {
        void artistQueries.similarArtists(info.similarArtist).then((sim) => {
          if (active) setSimilarArtists(sim)
        })
      }
    })
    return () => {
      active = false
    }
  }, [id])

  if (!artist) {
    return (
      <Page>
        <div className="empty-note secondary">Loading artist…</div>
      </Page>
    )
  }

  const isStarred = !!artist.starred
  const songsToPlay = allSongs.length > 0 ? allSongs : topSongs
  const top5Songs = topSongs.slice(0, 5)
  const bio = stripHtml(artistInfo?.biography)

  const handlePlayAll = (shuffle: boolean) => {
    if (songsToPlay.length > 0) {
      player.play(songsToPlay, 0, shuffle)
    }
  }

  const handleToggleStar = () => {
    void setStarred('artist', artist.id, !isStarred)
  }

  return (
    <Page>
      {/* Hero Header */}
      <header className="artist-hero">
        <div className="artist-hero-art">
          <Artwork coverArt={artistCover} size={220} round />
        </div>
        <div className="artist-hero-meta">
          <h1 className="artist-hero-title">{artist.name}</h1>
          <div className="artist-hero-sub">
            {albums.length} album{albums.length === 1 ? '' : 's'}
            {allSongs.length > 0 ? ` · ${allSongs.length} songs` : ''}
          </div>
          <div className="artist-hero-actions">
            <button
              className="glass-button prominent"
              onClick={() => handlePlayAll(false)}
              disabled={songsToPlay.length === 0}
            >
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button
              className="glass-button"
              onClick={() => handlePlayAll(true)}
              disabled={songsToPlay.length === 0}
            >
              <Shuffle size={18} /> Shuffle
            </button>
            <button
              className={`glass-button icon artist-love-btn${isStarred ? ' tinted' : ''}`}
              onClick={handleToggleStar}
              aria-label={isStarred ? 'Unfavorite' : 'Favorite'}
            >
              <Heart
                size={20}
                fill={isStarred ? 'var(--accent)' : 'none'}
                color={isStarred ? 'var(--accent)' : 'currentColor'}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Top Songs */}
      {top5Songs.length > 0 && (
        <section className="artist-top-songs-section">
          <div className="artist-top-songs-header">
            <SectionHeader title="Top Songs" />
            {topSongs.length > 5 && (
              <button
                className="see-all-btn"
                onClick={() => router.push({ kind: 'artistTopSongs', id })}
              >
                See All
              </button>
            )}
          </div>
          <div className="artist-top-songs-list">
            {top5Songs.map((song, index) => (
              <SongRow
                key={song.id}
                song={song}
                showArtwork
                onPlay={() => player.play(topSongs, index)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Albums Grid */}
      {albums.length > 0 && (
        <section style={{ marginTop: '28px' }}>
          <SectionHeader title="Albums" />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
              gap: '20px'
            }}
          >
            {albums.map((album) => (
              <div
                key={album.id}
                onContextMenu={(e) => openAlbumMenu(e, album)}
                style={{ display: 'contents' }}
              >
                <AlbumTile album={album} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Appears On */}
      {appearsOn.length > 0 && (
        <section style={{ marginTop: '32px' }}>
          <SectionHeader title="Appears On" />
          <div className="carousel-row">
            {appearsOn.map((album) => (
              <div
                key={album.id}
                onContextMenu={(e) => openAlbumMenu(e, album)}
                style={{ display: 'contents' }}
              >
                <AlbumTile album={album} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* About (Biography) */}
      {bio ? (
        <section className="artist-about-section">
          <SectionHeader title="About" />
          <div className={`artist-bio-text${isBioExpanded ? '' : ' collapsed'}`}>
            {bio}
          </div>
          {bio.length > 250 && (
            <button
              className="artist-bio-more-btn"
              onClick={() => setIsBioExpanded((v) => !v)}
            >
              {isBioExpanded ? 'Less' : 'More'}
            </button>
          )}
        </section>
      ) : null}

      {/* Similar Artists */}
      {similarArtists.length > 0 && (
        <section style={{ marginTop: '24px' }}>
          <SectionHeader title="Similar Artists" />
          <div className="similar-artists-row">
            {similarArtists.map((sim) => (
              <button
                key={sim.id}
                className="similar-artist-tile"
                onClick={() => router.push({ kind: 'artist', id: sim.id })}
              >
                <Artwork coverArt={sim.coverArt} size={110} round />
                <div className="similar-artist-name one-line">{sim.name}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </Page>
  )
}
