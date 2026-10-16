import { useCurrentRoute, type Route, type Section } from '@/app/router'
import { useCurrentSong } from '@/core/playback/playerEngine'
import { AlbumDetail } from '../screens/AlbumDetail'
import { Albums } from '../screens/Albums'
import { ArtistDetail } from '../screens/ArtistDetail'
import { Artists } from '../screens/Artists'
import { Home } from '../screens/Home'
import { Songs } from '../screens/Songs'
import { MiniPlayer } from './MiniPlayer'
import { Sidebar } from './Sidebar'

function routeView(route: Route) {
  switch (route.kind) {
    case 'album':
      return <AlbumDetail key={route.id} id={route.id} />
    case 'artist':
      return <ArtistDetail key={route.id} id={route.id} />
    case 'albumList':
      return <Albums key={route.homeKind} title={route.title} homeKind={route.homeKind} />
    default:
      return null
  }
}

function sectionView(section: Section) {
  switch (section) {
    case 'home':
      return <Home />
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
    default:
      return null
  }
}

export function Shell() {
  const { section, route } = useCurrentRoute()
  const hasSong = !!useCurrentSong()
  return (
    <div className={`shell${hasSong ? ' has-mini' : ''}`}>
      <Sidebar />
      <main className="content" key={section + (route ? JSON.stringify(route) : '')}>
        {route ? routeView(route) : sectionView(section)}
      </main>
      <MiniPlayer />
    </div>
  )
}
