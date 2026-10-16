import { useCurrentRoute, type Route, type Section } from '@/app/router'
import { useUI } from '@/app/uiState'
import { useCurrentSong } from '@/core/playback/playerEngine'
import { SongMenuHost } from '../design/SongMenu'
import { KnightView } from '../knight/KnightView'
import { FullPlayer } from '../player/FullPlayer'
import { AlbumDetail } from '../screens/AlbumDetail'
import { Albums } from '../screens/Albums'
import { ArtistDetail } from '../screens/ArtistDetail'
import { Artists } from '../screens/Artists'
import { ArtistTopSongs } from '../screens/ArtistTopSongs'
import { Downloads } from '../screens/Downloads'
import { GenreDetail } from '../screens/GenreDetail'
import { Genres } from '../screens/Genres'
import { Home } from '../screens/Home'
import { PlaylistDetail } from '../screens/PlaylistDetail'
import { Playlists } from '../screens/Playlists'
import { RadioStations } from '../screens/Radio'
import { Search } from '../screens/Search'
import { Settings, SettingsPage } from '../screens/settings/Settings'
import { Songs } from '../screens/Songs'
import { useGlobalHotkeys } from './hotkeys'
import { MiniPlayer } from './MiniPlayer'
import { Sidebar } from './Sidebar'
import { TransfersPill } from './TransfersPill'
import { UpdateBanner } from './UpdateBanner'

function routeView(route: Route) {
  switch (route.kind) {
    case 'album':
      return <AlbumDetail key={route.id} id={route.id} />
    case 'artist':
      return <ArtistDetail key={route.id} id={route.id} />
    case 'artistTopSongs':
      return <ArtistTopSongs key={route.id} id={route.id} />
    case 'playlist':
      return <PlaylistDetail key={route.id} id={route.id} />
    case 'genre':
      return <GenreDetail key={route.name} name={route.name} />
    case 'albumList':
      return <Albums key={route.homeKind} title={route.title} homeKind={route.homeKind} />
    case 'settingsPage':
      return <SettingsPage key={route.page} page={route.page} />
  }
}

function sectionView(section: Section) {
  switch (section) {
    case 'home':
      return <Home />
    case 'search':
      return <Search />
    case 'knight':
      return <KnightView />
    case 'settings':
      return <Settings />
    case 'albums':
      return <Albums title="Albums" />
    case 'favoriteAlbums':
      return <Albums title="Favorite Albums" starred />
    case 'artists':
      return <Artists title="Artists" />
    case 'favoriteArtists':
      return <Artists title="Favorite Artists" starred />
    case 'songs':
      return <Songs title="Songs" />
    case 'favoriteSongs':
      return <Songs title="Favorite Songs" starred />
    case 'downloads':
      return <Downloads />
    case 'radio':
      return <RadioStations />
    case 'genres':
      return <Genres />
    case 'playlists':
      return <Playlists />
  }
}

export function Shell() {
  const { section, route } = useCurrentRoute()
  const hasSong = !!useCurrentSong()
  const playerOpen = useUI((s) => s.playerOpen)
  useGlobalHotkeys()
  return (
    <div className={`shell${hasSong ? ' has-mini' : ''}`}>
      <Sidebar />
      <main className="content" key={section + (route ? JSON.stringify(route) : '')}>
        {route ? routeView(route) : sectionView(section)}
      </main>
      {!playerOpen && <TransfersPill />}
      {!playerOpen && <UpdateBanner />}
      {!playerOpen && <MiniPlayer />}
      {playerOpen && <FullPlayer />}
      <SongMenuHost />
    </div>
  )
}
