import { useVirtualizer } from '@tanstack/react-virtual'
import { Shuffle } from 'lucide-react'
import { useCallback, useRef } from 'react'
import type { Song } from '@/core/api/models'
import { useLiveQuery } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import { player } from '@/core/playback/playerEngine'
import { Page, usePageScroll } from '../design/Page'
import { SongRow } from '../design/SongRow'

const ROW_H = 60

function SongList({ songs }: { songs: Song[] }) {
  const scroll = usePageScroll()
  const box = useRef<HTMLDivElement>(null)
  const v = useVirtualizer({
    count: songs.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW_H,
    overscan: 10,
    useFlushSync: false,
    scrollMargin: box.current?.offsetTop ?? 0
  })
  const playAt = useCallback((i: number) => player.play(songs, i), [songs])
  return (
    <div ref={box} style={{ height: v.getTotalSize(), position: 'relative' }}>
      {v.getVirtualItems().map((item) => (
        <div key={songs[item.index].id} className="virtual-row" style={{ transform: `translateY(${item.start - v.options.scrollMargin}px)`, height: ROW_H }}>
          <SongRow song={songs[item.index]} showArtwork index={item.index} onPlay={playAt} />
        </div>
      ))}
    </div>
  )
}

export function Songs({ title, starred }: { title: string; starred?: boolean }) {
  const songs = useLiveQuery(() => (starred ? repo.starredSongs() : repo.allSongs()), ['song'], [starred])
  return (
    <Page
      title={title}
      toolbar={
        songs?.length ? (
          <button className="glass-button tinted small" onClick={() => player.play(songs, 0, true)}>
            <Shuffle size={16} /> Shuffle
          </button>
        ) : null
      }
    >
      {songs && songs.length === 0 && <p className="secondary empty-note">No songs yet.</p>}
      {songs && <SongList songs={songs} />}
    </Page>
  )
}
