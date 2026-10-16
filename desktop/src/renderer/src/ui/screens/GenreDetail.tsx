import { useVirtualizer } from '@tanstack/react-virtual'
import { Play, Shuffle } from 'lucide-react'
import { useRef, useState, useCallback } from 'react'
import type { Song } from '@/core/api/models'
import { collectionQueries } from '@/core/library/collectionQueries'
import { useLiveQuery } from '@/core/library/db'
import { player } from '@/core/playback/playerEngine'
import { Page, usePageScroll } from '../design/Page'
import { SectionHeader } from '../design/SectionHeader'
import { SongRow } from '../design/SongRow'
import { AlbumGrid } from './AlbumGrid'
import '@/styles/collections.css'

const ROW_H = 60

function VirtualGenreSongList({ songs }: { songs: Song[] }) {
  const scroll = usePageScroll()
  const box = useRef<HTMLDivElement>(null)
  const playAt = useCallback((index: number) => player.play(songs, index), [songs])
  const v = useVirtualizer({
    count: songs.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW_H,
    overscan: 8,
    useFlushSync: false,
    scrollMargin: box.current?.offsetTop ?? 0
  })

  return (
    <div ref={box} style={{ height: v.getTotalSize(), position: 'relative' }}>
      {v.getVirtualItems().map((item) => {
        const s = songs[item.index]
        return (
          <div
            key={s.id}
            className="virtual-row"
            style={{
              transform: `translateY(${item.start - v.options.scrollMargin}px)`,
              height: ROW_H
            }}
          >
            <SongRow
              song={s}
              showArtwork
              index={item.index}
              onPlay={playAt}
            />
          </div>
        )
      })}
    </div>
  )
}

export function GenreDetail({ name }: { name: string }) {
  const albums = useLiveQuery(() => collectionQueries.genreAlbums(name), ['album'], [name]) ?? []
  const songs = useLiveQuery(() => collectionQueries.genreSongs(name), ['song'], [name]) ?? []

  const [expanded, setExpanded] = useState(false)

  const hasAlbums = albums.length > 0
  const hasSongs = songs.length > 0
  const displayedSongs = expanded || songs.length <= 50 ? songs : songs.slice(0, 50)

  return (
    <Page title={name}>
      <div className="genre-detail-header">
        <div className="genre-detail-actions">
          <button
            className="glass-button tinted"
            onClick={() => player.play(songs, 0)}
            disabled={!hasSongs}
          >
            <Play size={18} fill="currentColor" /> Play
          </button>
          <button
            className="glass-button tinted"
            onClick={() => player.play(songs, 0, true)}
            disabled={!hasSongs}
          >
            <Shuffle size={18} /> Shuffle
          </button>
        </div>
      </div>

      {!hasAlbums && !hasSongs && (
        <p className="secondary empty-note">No music found for {name}.</p>
      )}

      {hasAlbums && (
        <section style={{ marginBottom: 36 }}>
          <SectionHeader title="Albums" />
          <AlbumGrid albums={albums} />
        </section>
      )}

      {hasSongs && (
        <section className="genre-songs-section">
          <SectionHeader title="Songs" />

          {expanded ? (
            <VirtualGenreSongList songs={songs} />
          ) : (
            <div className="song-list">
              {displayedSongs.map((s, index) => (
                <SongRow
                  key={s.id}
                  song={s}
                  showArtwork
                  onPlay={() => player.play(songs, index)}
                />
              ))}

              {songs.length > 50 && (
                <div style={{ paddingTop: 16 }}>
                  <button
                    className="glass-button small tinted"
                    onClick={() => setExpanded(true)}
                  >
                    See all ({songs.length} songs)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </Page>
  )
}
