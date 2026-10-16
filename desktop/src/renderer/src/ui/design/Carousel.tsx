import type { Album } from '@/core/api/models'
import { AlbumTile } from './AlbumTile'
import { SectionHeader } from './SectionHeader'

/** Horizontal album row with a "Title ›" header (AlbumCarousel.swift). Hidden when empty. */
export function Carousel({ title, albums, onMore }: { title: string; albums?: Album[]; onMore?: () => void }) {
  if (!albums?.length) return null
  return (
    <section className="carousel">
      <SectionHeader title={title} onMore={onMore} />
      <div className="carousel-row">
        {albums.map((a) => (
          <AlbumTile key={a.id} album={a} />
        ))}
      </div>
    </section>
  )
}
