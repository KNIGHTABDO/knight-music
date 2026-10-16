import {
  ChevronDown, Disc3, Download, Heart, Home, ListMusic, Mic2, Music2, Radio, Search, Settings, Shapes, Sparkles, Star, UserRound
} from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { router, useRouter, type Section } from '@/app/router'
import { useSyncStatus } from '@/core/library/syncEngine'

type Item = { section: Section; label: string; icon: ComponentType<{ size?: number; strokeWidth?: number }> }

const top: Item[] = [
  { section: 'home', label: 'Home', icon: Home },
  { section: 'search', label: 'Search', icon: Search },
  { section: 'knight', label: 'Knight', icon: Sparkles },
  { section: 'settings', label: 'Settings', icon: Settings }
]

const library: Item[] = [
  { section: 'artists', label: 'Artists', icon: Mic2 },
  { section: 'albums', label: 'Albums', icon: Disc3 },
  { section: 'songs', label: 'Songs', icon: Music2 },
  { section: 'favoriteArtists', label: 'Favorite Artists', icon: UserRound },
  { section: 'favoriteAlbums', label: 'Favorite Albums', icon: Star },
  { section: 'favoriteSongs', label: 'Favorite Songs', icon: Heart },
  { section: 'downloads', label: 'Downloaded Songs', icon: Download },
  { section: 'radio', label: 'Radio Stations', icon: Radio },
  { section: 'genres', label: 'Genres', icon: Shapes },
  { section: 'playlists', label: 'Playlists', icon: ListMusic }
]

/** Floating rounded sidebar (TabView .sidebarAdaptable on iPad, ref/IMG_1160). */
export function Sidebar() {
  const section = useRouter((s) => s.section)
  const [open, setOpen] = useState(true)
  const sync = useSyncStatus()
  const row = (item: Item) => {
    const Icon = item.icon
    return (
      <button key={item.section} className={`side-item${section === item.section ? ' selected' : ''}`} onClick={() => router.select(item.section)}>
        <Icon size={20} strokeWidth={2} />
        <span>{item.label}</span>
      </button>
    )
  }
  return (
    <nav className="sidebar glass strong">
      <div className="side-head drag">KNIGHT</div>
      <div className="side-list">
        {top.map(row)}
        <button className="side-group" onClick={() => setOpen(!open)}>
          <span>Library</span>
          <ChevronDown size={18} style={{ transform: open ? undefined : 'rotate(-90deg)', transition: 'transform .25s var(--snappy)' }} />
        </button>
        {open && library.map(row)}
      </div>
      {sync.isSyncing && (
        <div className="side-sync secondary">
          <span>{sync.phase || 'Syncing…'}</span>
          <div className="side-sync-bar">
            <i style={{ width: `${Math.round(sync.fraction * 100)}%` }} />
          </div>
        </div>
      )}
    </nav>
  )
}
