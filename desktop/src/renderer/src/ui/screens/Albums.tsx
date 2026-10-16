import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { Page } from '../design/Page'
import { AlbumGrid } from './AlbumGrid'

export function Albums({ title, starred, homeKind }: { title: string; starred?: boolean; homeKind?: string }) {
  const albums = useLiveQuery(
    () => (homeKind ? repo.homeList(homeKind) : starred ? repo.starredAlbums() : repo.albums()),
    ['album', 'homeList'],
    [homeKind, starred]
  )
  return (
    <Page title={title}>
      {albums && albums.length === 0 && <p className="secondary empty-note">No albums yet.</p>}
      {albums && <AlbumGrid albums={albums} />}
    </Page>
  )
}
