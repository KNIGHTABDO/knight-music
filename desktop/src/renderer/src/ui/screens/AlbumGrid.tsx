import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef, useState } from 'react'
import type { Album } from '@/core/api/models'
import { AlbumTile } from '../design/AlbumTile'
import { usePageScroll } from '../design/Page'

const MIN_TILE = 170
const GAP = 20
const TEXT_H = 44

/** Virtualized adaptive grid: rows of N tiles where N fits ≥170 pt tiles (2 on narrow, 5–7 wide). */
export function AlbumGrid({ albums }: { albums: Album[] }) {
  const scroll = usePageScroll()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const cols = Math.max(2, Math.floor((width + GAP) / (MIN_TILE + GAP)))
  const tile = (width - GAP * (cols - 1)) / cols
  const rows = Math.ceil(albums.length / cols)
  const v = useVirtualizer({
    count: rows,
    getScrollElement: () => scroll.current,
    estimateSize: () => tile + TEXT_H + GAP,
    overscan: 4,
    useFlushSync: false,
    scrollMargin: box.current?.offsetTop ?? 0
  })
  useEffect(() => v.measure(), [tile, v])
  return (
    <div ref={box} className="album-grid" style={{ height: v.getTotalSize(), position: 'relative' }}>
      {v.getVirtualItems().map((row) => (
        <div
          key={row.key}
          className="album-grid-row"
          style={{
            transform: `translateY(${row.start - v.options.scrollMargin}px)`,
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            gap: GAP
          }}
        >
          {albums.slice(row.index * cols, row.index * cols + cols).map((a) => (
            <AlbumTile key={a.id} album={a} size={tile} />
          ))}
        </div>
      ))}
    </div>
  )
}
