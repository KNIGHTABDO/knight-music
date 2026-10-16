import { memo, useState } from 'react'
import { useApp } from '@/app/appModel'
import { Music } from 'lucide-react'

/** Pixel sizes requested from getCoverArt (downsampled server-side, cached by Chromium). */
export function coverSizeFor(displayPx: number): number {
  const target = displayPx * Math.min(window.devicePixelRatio || 1, 2)
  return [64, 100, 150, 200, 300, 400, 600, 1000].find((s) => s >= target) ?? 1000
}

interface Props {
  coverArt?: string | null
  size: number
  radius?: number | string
  round?: boolean
  className?: string
  style?: React.CSSProperties
}

/** Square artwork with a soft placeholder and a crossfade once the image decodes (ArtworkView.swift). */
export const Artwork = memo(function Artwork({ coverArt, size, radius = 'var(--r-tile)', round, className, style }: Props) {
  const client = useApp((s) => s.client)
  const [failed, setFailed] = useState(false)
  const src = coverArt && client ? client.coverArtURL(coverArt, coverSizeFor(size)) : undefined
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        aspectRatio: '1',
        width: '100%',
        borderRadius: round ? '50%' : radius,
        overflow: 'hidden',
        background: 'linear-gradient(145deg, #2c2c2e, #1c1c1e)',
        boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.08)',
        ...style
      }}
    >
      {(!src || failed) && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--label-3)' }}>
          <Music size={Math.max(16, size * 0.3)} strokeWidth={1.5} />
        </div>
      )}
      {src && !failed && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          // Fade in via the DOM, not state: avoids a React render per cover while scrolling long grids.
          onLoad={(e) => (e.currentTarget.style.opacity = '1')}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0, transition: 'opacity 0.35s ease', display: 'block' }}
        />
      )}
    </div>
  )
})
