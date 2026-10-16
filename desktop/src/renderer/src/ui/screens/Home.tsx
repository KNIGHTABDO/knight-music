import { router } from '@/app/router'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { useSyncStatus } from '@/core/library/syncEngine'
import { Carousel } from '../design/Carousel'
import { Page } from '../design/Page'

const sections = [
  { kind: 'recent', title: 'Recently Played' },
  { kind: 'newest', title: 'Recently Added' },
  { kind: 'frequent', title: 'Most Played' },
  { kind: 'starred', title: 'Favorites' },
  { kind: 'random', title: 'Random' }
] as const

function HomeSection({ kind, title }: { kind: string; title: string }) {
  const albums = useLiveQuery(() => repo.homeList(kind), ['homeList', 'album'], [kind])
  return <Carousel title={title} albums={albums} onMore={() => router.push({ kind: 'albumList', title, homeKind: kind })} />
}

export function Home() {
  const sync = useSyncStatus()
  return (
    <Page title="Home">
      {sync.isInitial && <p className="secondary empty-note">Building your library for the first time… {Math.round(sync.fraction * 100)}%</p>}
      {sections.map((s) => (
        <HomeSection key={s.kind} kind={s.kind} title={s.title} />
      ))}
    </Page>
  )
}
