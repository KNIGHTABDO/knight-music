import { ArrowDownToLine, ChevronDown, Heart } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  collectionQueries,
  type AlbumFilter,
  type AlbumSort
} from '@/core/library/collectionQueries'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { Page } from '../design/Page'
import { AlbumGrid } from './AlbumGrid'
import '@/styles/collections.css'

const SORT_LABELS: Record<AlbumSort, string> = {
  title: 'Title',
  artist: 'Artist',
  year: 'Year',
  recentlyAdded: 'Recently Added',
  mostPlayed: 'Most Played'
}

export function Albums({
  title,
  starred,
  homeKind
}: {
  title: string
  starred?: boolean
  homeKind?: string
}) {
  const [sort, setSort] = useState<AlbumSort>(() => {
    const saved = localStorage.getItem('albums_sort_order') as AlbumSort | null
    if (saved && saved in SORT_LABELS) return saved
    return 'title'
  })

  const [filter, setFilter] = useState<AlbumFilter>(() => (starred ? 'favorites' : 'all'))
  const [showSortMenu, setShowSortMenu] = useState(false)
  const sortMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setShowSortMenu(false)
      }
    }
    if (showSortMenu) {
      document.addEventListener('pointerdown', handleOutsideClick)
    }
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
    }
  }, [showSortMenu])

  const handleSortChange = (newSort: AlbumSort) => {
    setSort(newSort)
    localStorage.setItem('albums_sort_order', newSort)
    setShowSortMenu(false)
  }

  const toggleFilter = (target: 'favorites' | 'downloaded') => {
    setFilter((prev) => (prev === target ? 'all' : target))
  }

  // Home kind reads repo.homeList directly; standard albums uses collectionQueries with sort & filter
  const albums = useLiveQuery(
    () =>
      homeKind
        ? repo.homeList(homeKind)
        : collectionQueries.albums({ sort, filter, starred }),
    homeKind ? ['album', 'homeList'] : ['album', 'song', 'download'],
    [homeKind, sort, filter, starred]
  )

  const toolbar = !homeKind ? (
    <div className="albums-toolbar-capsule glass strong">
      <button
        className={`toolbar-segment-btn${filter === 'favorites' ? ' active' : ''}`}
        onClick={() => toggleFilter('favorites')}
        aria-pressed={filter === 'favorites'}
      >
        <Heart size={14} fill={filter === 'favorites' ? 'currentColor' : 'none'} />
        <span>Favorites</span>
      </button>

      <button
        className={`toolbar-segment-btn${filter === 'downloaded' ? ' active' : ''}`}
        onClick={() => toggleFilter('downloaded')}
        aria-pressed={filter === 'downloaded'}
      >
        <ArrowDownToLine size={14} />
        <span>Downloaded</span>
      </button>

      <div className="toolbar-divider" />

      <div className="toolbar-dropdown" ref={sortMenuRef}>
        <button
          className="toolbar-segment-btn"
          onClick={() => setShowSortMenu((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={showSortMenu}
        >
          <span>Sort: {SORT_LABELS[sort]}</span>
          <ChevronDown size={14} />
        </button>

        {showSortMenu && (
          <div
            className="context-menu-popover glass strong"
            style={{ top: '38px', right: 0, minWidth: 160 }}
          >
            {(Object.keys(SORT_LABELS) as AlbumSort[]).map((sortKey) => (
              <button
                key={sortKey}
                className={`context-menu-item${sort === sortKey ? ' active' : ''}`}
                style={sort === sortKey ? { color: 'var(--accent)', fontWeight: 600 } : undefined}
                onClick={() => handleSortChange(sortKey)}
              >
                {SORT_LABELS[sortKey]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  ) : null

  return (
    <Page title={title} toolbar={toolbar}>
      {albums && albums.length === 0 && <p className="secondary empty-note">No albums found.</p>}
      {albums && albums.length > 0 && <AlbumGrid albums={albums} />}
    </Page>
  )
}
