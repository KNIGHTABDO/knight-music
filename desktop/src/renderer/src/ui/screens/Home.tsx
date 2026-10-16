import { Dices, Shuffle, Sparkles } from 'lucide-react'
import { useApp } from '@/app/appModel'
import { router } from '@/app/router'
import { ui } from '@/app/uiState'
import type { Song } from '@/core/api/models'
import { collectionQueries } from '@/core/library/collectionQueries'
import { db, useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { useSyncStatus } from '@/core/library/syncEngine'
import { player, usePlayer } from '@/core/playback/playerEngine'
import { toast } from '@/core/support/toasts'
import { Artwork } from '../design/Artwork'
import { Carousel } from '../design/Carousel'
import { Page } from '../design/Page'
import { PlaylistTile } from '../design/PlaylistTile'
import { SectionHeader } from '../design/SectionHeader'
import './Home.css'

const albumSections = [
  { kind: 'recent', title: 'Recently Played' },
  { kind: 'newest', title: 'Recently Added' },
  { kind: 'frequent', title: 'Most Played' },
  { kind: 'starred', title: 'Favorites' },
  { kind: 'random', title: 'Random' }
] as const

function HomeSection({ kind, title }: { kind: string; title: string }) {
  const albums = useLiveQuery(() => repo.homeList(kind), ['homeList', 'album'], [kind])
  return (
    <Carousel
      title={title}
      albums={albums}
      onMore={() => router.push({ kind: 'albumList', title, homeKind: kind })}
    />
  )
}

function UpNextShelf() {
  const queue = usePlayer((s) => s.queue)
  const currentIndex = usePlayer((s) => s.index)

  if (currentIndex < 0 || currentIndex >= queue.length - 1) {
    return null
  }

  // Upcoming queue songs after current, max 20
  const upcoming = queue.slice(currentIndex + 1, currentIndex + 1 + 20)
  if (upcoming.length === 0) return null

  return (
    <section className="carousel up-next-shelf">
      <SectionHeader
        title="Up Next"
        onMore={() => {
          ui.openPlayer()
          ui.setPlayerPanel('queue')
        }}
      />
      <div className="carousel-row">
        {upcoming.map((song, offset) => {
          const queueIndex = currentIndex + 1 + offset
          return (
            <button
              key={`${song.id}-${queueIndex}`}
              className="album-tile"
              onClick={() => player.jump(queueIndex)}
              title={`Play ${song.title}`}
            >
              <Artwork coverArt={song.coverArt} size={180} />
              <div className="tile-title one-line">{song.title}</div>
              <div className="tile-sub one-line secondary">{song.artist}</div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function PlaylistsShelf() {
  const playlists = useLiveQuery(() => collectionQueries.playlists(), ['playlist'])
  if (!playlists || playlists.length === 0) return null

  return (
    <section className="carousel">
      <SectionHeader title="Playlists" onMore={() => router.select('playlists')} />
      <div className="carousel-row">
        {playlists.map((playlist) => (
          <PlaylistTile key={playlist.id} playlist={playlist} />
        ))}
      </div>
    </section>
  )
}

export function Home() {
  const sync = useSyncStatus()

  const handleShuffleAll = async () => {
    try {
      const songs = await db.all<Song>('SELECT * FROM song ORDER BY title COLLATE NOCASE')
      if (songs.length === 0) {
        toast('No songs in library', 'info')
        return
      }
      player.play(songs, 0, true)
    } catch {
      toast('Could not shuffle library', 'error')
    }
  }

  const handlePlayRandom = async () => {
    try {
      const client = useApp.getState().client
      const offline = useApp.getState().offline
      let songs: Song[] = []

      if (client && !offline) {
        try {
          songs = await client.getRandomSongs(50)
        } catch {
          // Fall back to local DB sample below
        }
      }

      if (songs.length === 0) {
        songs = await db.all<Song>('SELECT * FROM song ORDER BY RANDOM() LIMIT 50')
      }

      if (songs.length === 0) {
        toast('No songs in library', 'info')
        return
      }

      player.play(songs, 0, false)
    } catch {
      toast('Could not play random songs', 'error')
    }
  }

  const toolbar = (
    <div className="home-toolbar">
      <button
        type="button"
        className="glass-button icon"
        onClick={() => void handleShuffleAll()}
        title="Shuffle All"
        aria-label="Shuffle All"
      >
        <Shuffle size={18} />
      </button>
      <button
        type="button"
        className="glass-button icon"
        onClick={() => void handlePlayRandom()}
        title="Play Random Songs"
        aria-label="Play Random Songs"
      >
        <Dices size={18} />
      </button>
      <button
        type="button"
        className="glass-button icon"
        onClick={() => ui.askKnight('')}
        title="Ask Knight"
        aria-label="Ask Knight"
      >
        <Sparkles size={18} />
      </button>
    </div>
  )

  return (
    <Page title="Home" toolbar={toolbar}>
      {sync.isInitial && (
        <p className="secondary empty-note">
          Building your library for the first time… {Math.round(sync.fraction * 100)}%
        </p>
      )}

      {/* Up Next shelf */}
      <UpNextShelf />

      {/* 5 Album shelves */}
      {albumSections.map((s) => (
        <HomeSection key={s.kind} kind={s.kind} title={s.title} />
      ))}

      {/* Playlists shelf */}
      <PlaylistsShelf />
    </Page>
  )
}
