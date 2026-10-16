import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronRight } from 'lucide-react'
import { memo, useMemo, useRef } from 'react'
import { router } from '@/app/router'
import type { Artist } from '@/core/api/models'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { Artwork } from '../design/Artwork'
import { Page, usePageScroll } from '../design/Page'

const ROW_H = 72
const LETTERS = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

function letterOf(a: Artist): string {
  const c = (a.sortName || a.name).trim().charAt(0).toUpperCase()
  return c >= 'A' && c <= 'Z' ? c : '#'
}

const ArtistRow = memo(function ArtistRow({ artist, top }: { artist: Artist; top: number }) {
  return (
    <button
      className="artist-row"
      style={{ transform: `translateY(${top}px)`, height: ROW_H }}
      onClick={() => router.push({ kind: 'artist', id: artist.id })}
    >
      <div className="artist-img">
        <Artwork coverArt={artist.coverArt} size={56} round />
      </div>
      <span className="artist-name one-line">{artist.name}</span>
      <ChevronRight size={18} className="tertiary" />
    </button>
  )
})

function ArtistList({ artists }: { artists: Artist[] }) {
  const scroll = usePageScroll()
  const box = useRef<HTMLDivElement>(null)
  const v = useVirtualizer({
    count: artists.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW_H,
    overscan: 8,
    useFlushSync: false,
    scrollMargin: box.current?.offsetTop ?? 0
  })
  const firstIndex = useMemo(() => {
    const m = new Map<string, number>()
    artists.forEach((a, i) => {
      const l = letterOf(a)
      if (!m.has(l)) m.set(l, i)
    })
    return m
  }, [artists])
  const jump = (l: string) => {
    const i = firstIndex.get(l) ?? [...firstIndex.entries()].find(([k]) => k > l)?.[1]
    if (i !== undefined) v.scrollToIndex(i, { align: 'start' })
  }
  return (
    <>
      <div ref={box} style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((item) => {
          const a = artists[item.index]
          return (
            <ArtistRow key={a.id} artist={a} top={item.start - v.options.scrollMargin} />
          )
        })}
      </div>
      <div className="az-index">
        {LETTERS.map((l) => (
          <button key={l} onClick={() => jump(l)}>
            {l}
          </button>
        ))}
      </div>
    </>
  )
}

export function Artists({ title, starred }: { title: string; starred?: boolean }) {
  const artists = useLiveQuery(() => (starred ? repo.starredArtists() : repo.artists()), ['artist'], [starred])
  return (
    <Page title={title}>
      {artists && artists.length === 0 && <p className="secondary empty-note">No artists yet.</p>}
      {artists && <ArtistList artists={artists} />}
    </Page>
  )
}
