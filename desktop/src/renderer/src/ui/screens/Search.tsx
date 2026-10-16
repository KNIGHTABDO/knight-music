import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { Search as SearchIcon, X, Clock, ChevronRight } from 'lucide-react'
import { router } from '@/app/router'
import { useApp } from '@/app/appModel'
import type { Album, Artist, Genre } from '@/core/api/models'
import {
  getGenres,
  searchLocal,
  type SearchResults
} from '@/core/library/searchQueries'
import { player } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { AlbumTile } from '../design/AlbumTile'
import { Page } from '../design/Page'
import { SectionHeader } from '../design/SectionHeader'
import { SongRow } from '../design/SongRow'
import { openAlbumMenu } from '../design/SongMenu'
import './Search.css'

type TopHit =
  | { kind: 'artist'; artist: Artist }
  | { kind: 'album'; album: Album }

function findTopHit(q: string, artists: Artist[], albums: Album[]): TopHit | null {
  const norm = q.trim().toLowerCase()
  if (!norm) return null

  // 1. Exact match
  const exactArtist = artists.find((a) => a.name.toLowerCase() === norm)
  if (exactArtist) return { kind: 'artist', artist: exactArtist }

  const exactAlbum = albums.find((a) => a.name.toLowerCase() === norm)
  if (exactAlbum) return { kind: 'album', album: exactAlbum }

  // 2. Prefix match
  const prefixArtist = artists.find((a) => a.name.toLowerCase().startsWith(norm))
  const prefixAlbum = albums.find((a) => a.name.toLowerCase().startsWith(norm))

  if (prefixArtist && prefixAlbum) {
    const artistDiff = prefixArtist.name.length - norm.length
    const albumDiff = prefixAlbum.name.length - norm.length
    return artistDiff <= albumDiff
      ? { kind: 'artist', artist: prefixArtist }
      : { kind: 'album', album: prefixAlbum }
  } else if (prefixArtist) {
    return { kind: 'artist', artist: prefixArtist }
  } else if (prefixAlbum) {
    return { kind: 'album', album: prefixAlbum }
  }

  // 3. Fallback to first if only one category present
  if (artists[0] && albums.length === 0) return { kind: 'artist', artist: artists[0] }
  if (albums[0] && artists.length === 0) return { kind: 'album', album: albums[0] }

  // 4. Substring match
  if (artists[0] && albums[0]) {
    const aContains = artists[0].name.toLowerCase().includes(norm)
    const bContains = albums[0].name.toLowerCase().includes(norm)
    if (aContains && !bContains) return { kind: 'artist', artist: artists[0] }
    if (bContains && !aContains) return { kind: 'album', album: albums[0] }
    if (aContains) return { kind: 'artist', artist: artists[0] }
  }

  return null
}

function mergeById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const seen = new Set(local.map((item) => item.id))
  const added = remote.filter((item) => !seen.has(item.id))
  return [...local, ...added]
}

export function Search() {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResults>({ artists: [], albums: [], songs: [] })
  const [genres, setGenres] = useState<Genre[]>([])
  const [recentSearches, setRecentSearches] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const client = useApp((s) => s.client)
  const offline = useApp((s) => s.offline)

  // Load recent searches and genres on mount
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('recent_searches') ?? '[]')
      if (Array.isArray(stored)) {
        setRecentSearches(stored.slice(0, 10))
      }
    } catch {}

    void getGenres().then(setGenres)
  }, [])

  // Global Ctrl+F / Cmd+F shortcut to focus search input
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const addRecent = useCallback((term: string) => {
    const t = term.trim()
    if (!t) return
    setRecentSearches((prev) => {
      const filtered = prev.filter((x) => x.toLowerCase() !== t.toLowerCase())
      const next = [t, ...filtered].slice(0, 10)
      try {
        localStorage.setItem('recent_searches', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  const removeRecent = useCallback((term: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setRecentSearches((prev) => {
      const next = prev.filter((x) => x.toLowerCase() !== term.toLowerCase())
      try {
        localStorage.setItem('recent_searches', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  const clearAllRecent = useCallback(() => {
    try {
      localStorage.removeItem('recent_searches')
    } catch {}
    setRecentSearches([])
  }, [])

  // Instant local FTS search + debounced remote search
  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResults({ artists: [], albums: [], songs: [] })
      return
    }

    let cancelled = false
    const currentQuery = trimmed

    // 1. Instant local search
    void searchLocal(currentQuery).then((localRes) => {
      if (!cancelled) {
        setResults(localRes)
      }
    })

    // 2. Debounced remote search (300ms)
    if (!client || offline) return

    const timer = setTimeout(async () => {
      try {
        const remote = await client.search3(currentQuery, {
          artistCount: 20,
          albumCount: 20,
          songCount: 25
        })
        if (cancelled) return

        setResults((prev) => ({
          artists: mergeById(prev.artists, remote.artist),
          albums: mergeById(prev.albums, remote.album),
          songs: mergeById(prev.songs, remote.song)
        }))
      } catch {
        // Ignore network search errors; local results already show
      }
    }, 300)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, client, offline])

  const topHit = useMemo(() => {
    return findTopHit(query, results.artists, results.albums)
  }, [query, results.artists, results.albums])

  const displayArtists = useMemo(() => {
    if (topHit?.kind === 'artist') {
      return results.artists.filter((a) => a.id !== topHit.artist.id).slice(0, 10)
    }
    return results.artists.slice(0, 10)
  }, [results.artists, topHit])

  const displayAlbums = useMemo(() => {
    if (topHit?.kind === 'album') {
      return results.albums.filter((a) => a.id !== topHit.album.id)
    }
    return results.albums
  }, [results.albums, topHit])

  const hasResults =
    results.artists.length > 0 || results.albums.length > 0 || results.songs.length > 0

  return (
    <Page title="Search">
      <div className="search-field-container">
        <div className="search-field">
          <SearchIcon size={20} className="search-field-icon" />
          <input
            ref={inputRef}
            className="search-input"
            autoFocus
            type="text"
            placeholder="Search artists, albums, songs…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                addRecent(query)
              }
            }}
          />
          {query.length > 0 && (
            <button
              className="search-clear-btn"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {!query.trim() ? (
        <div className="search-empty">
          {recentSearches.length > 0 && (
            <section className="recent-searches">
              <div className="recent-header">
                <span className="section-title">Recently Searched</span>
                <button className="recent-clear-all" onClick={clearAllRecent}>
                  Clear
                </button>
              </div>
              <div>
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    className="recent-item"
                    onClick={() => {
                      setQuery(term)
                      addRecent(term)
                    }}
                  >
                    <Clock size={16} className="recent-item-icon" />
                    <span className="recent-item-text">{term}</span>
                    <button
                      className="recent-remove-btn"
                      onClick={(e) => removeRecent(term, e)}
                      aria-label="Remove recent search"
                    >
                      <X size={14} />
                    </button>
                  </button>
                ))}
              </div>
            </section>
          )}

          {genres.length > 0 && (
            <section className="genres-section">
              <span className="section-title">Browse Genres</span>
              <div className="genre-chips-wrap">
                {genres.map((g) => (
                  <button
                    key={g.value}
                    className="genre-chip"
                    onClick={() => router.push({ kind: 'genre', name: g.value })}
                  >
                    {g.value}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : !hasResults ? (
        <div className="empty-note secondary">
          No results found for &ldquo;{query}&rdquo;
        </div>
      ) : (
        <div className="search-results-container">
          {/* Top Result Card */}
          {topHit && (
            <section>
              <SectionHeader title="Top Result" />
              {topHit.kind === 'artist' ? (
                <div
                  className="top-result-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    addRecent(query)
                    router.push({ kind: 'artist', id: topHit.artist.id })
                  }}
                >
                  <div className="top-result-art">
                    <Artwork coverArt={topHit.artist.coverArt} size={80} round />
                  </div>
                  <div className="top-result-info">
                    <div className="top-result-title one-line">{topHit.artist.name}</div>
                    <div className="top-result-sub secondary">Artist</div>
                    {topHit.artist.albumCount ? (
                      <div className="top-result-meta secondary">
                        {topHit.artist.albumCount} album{topHit.artist.albumCount === 1 ? '' : 's'}
                      </div>
                    ) : null}
                  </div>
                  <ChevronRight size={18} className="top-result-chevron" />
                </div>
              ) : (
                <div
                  className="top-result-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    addRecent(query)
                    router.push({ kind: 'album', id: topHit.album.id })
                  }}
                  onContextMenu={(e) => openAlbumMenu(e, topHit.album)}
                >
                  <div className="top-result-art">
                    <Artwork coverArt={topHit.album.coverArt} size={80} radius={8} />
                  </div>
                  <div className="top-result-info">
                    <div className="top-result-title one-line">{topHit.album.name}</div>
                    {topHit.album.artist && (
                      <div className="top-result-sub secondary one-line">{topHit.album.artist}</div>
                    )}
                    <div className="top-result-meta secondary">
                      Album{topHit.album.year ? ` · ${topHit.album.year}` : ''}
                    </div>
                  </div>
                  <ChevronRight size={18} className="top-result-chevron" />
                </div>
              )}
            </section>
          )}

          {/* Artists section */}
          {displayArtists.length > 0 && (
            <section>
              <SectionHeader title="Artists" />
              <div className="search-artists-row">
                {displayArtists.map((artist) => (
                  <button
                    key={artist.id}
                    className="search-artist-item"
                    onClick={() => {
                      addRecent(query)
                      router.push({ kind: 'artist', id: artist.id })
                    }}
                  >
                    <Artwork coverArt={artist.coverArt} size={100} round />
                    <div className="search-artist-name one-line">{artist.name}</div>
                    <div className="search-artist-sub secondary">Artist</div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Albums section */}
          {displayAlbums.length > 0 && (
            <section>
              <SectionHeader title="Albums" />
              <div className="carousel-row">
                {displayAlbums.map((album) => (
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

          {/* Songs section */}
          {results.songs.length > 0 && (
            <section>
              <SectionHeader title="Songs" />
              <div className="search-songs-list">
                {results.songs.map((song, index) => (
                  <SongRow
                    key={song.id}
                    song={song}
                    showArtwork
                    onPlay={() => {
                      addRecent(query)
                      player.play(results.songs, index)
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </Page>
  )
}
