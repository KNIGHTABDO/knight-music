import { ChevronRight } from 'lucide-react'
import { router } from '@/app/router'
import type { Genre } from '@/core/api/models'
import { collectionQueries } from '@/core/library/collectionQueries'
import { useLiveQuery } from '@/core/library/db'
import { Page } from '../design/Page'
import '@/styles/collections.css'

function genreHue(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash) % 360
}

function formatCounts(albumCount?: number | null, songCount?: number | null): string {
  const albums = albumCount ?? 0
  const songs = songCount ?? 0
  const albumsLabel = albums === 1 ? '1 album' : `${albums} albums`
  const songsLabel = songs === 1 ? '1 song' : `${songs} songs`
  return `${albumsLabel} · ${songsLabel}`
}

export function Genres() {
  const genres = useLiveQuery(() => collectionQueries.genres(), ['genre'])

  return (
    <Page title="Genres">
      {genres && genres.length === 0 && <p className="secondary empty-note">No genres yet.</p>}

      {genres && genres.length > 0 && (
        <div className="genres-list">
          {genres.map((g: Genre) => {
            const hue = genreHue(g.value)
            const firstLetter = g.value.trim().charAt(0).toUpperCase() || '♪'
            const bgGradient = `linear-gradient(135deg, hsl(${hue}, 70%, 48%), hsl(${(hue + 45) % 360}, 80%, 28%))`

            return (
              <button
                key={g.value}
                className="genre-row"
                onClick={() => router.push({ kind: 'genre', name: g.value })}
              >
                <div className="genre-tile-square" style={{ background: bgGradient }}>
                  {firstLetter}
                </div>
                <div className="genre-row-text">
                  <div className="genre-name one-line">{g.value}</div>
                  <div className="genre-sub one-line secondary">
                    {formatCounts(g.albumCount, g.songCount)}
                  </div>
                </div>
                <ChevronRight size={18} className="secondary" />
              </button>
            )
          })}
        </div>
      )}
    </Page>
  )
}
