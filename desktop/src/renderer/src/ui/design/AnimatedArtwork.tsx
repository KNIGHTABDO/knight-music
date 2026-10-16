import { useEffect, useRef, useState } from 'react'
import './AnimatedArtwork.css'

export interface AnimatedArtworkViewProps {
  src: string
  className?: string
  kind?: 'video' | 'image'
}

/**
 * Muted looping animated artwork view (port of AnimatedArtworkView.swift).
 * Uses <video muted loop playsInline autoPlay> for video or <img> for kind image.
 * Fades in on canplay/load, fills parent with object-fit cover, and pauses video on visibilitychange.
 * Never routes through Web Audio / AudioContext.
 */
export function AnimatedArtworkView({ src, className, kind }: AnimatedArtworkViewProps) {
  const isImage =
    kind === 'image' ||
    (!src.endsWith('.mp4') &&
      !src.startsWith('km-file://') &&
      (src.includes('getCoverArt') || /\.(webp|gif|png|jpe?g)($|\?)/i.test(src)))

  const videoRef = useRef<HTMLVideoElement>(null)
  const [loaded, setLoaded] = useState(false)

  // Reset loaded when source changes
  useEffect(() => {
    setLoaded(false)
  }, [src])

  // Pause when the document is hidden to save CPU
  useEffect(() => {
    if (isImage) return
    const handleVisibility = () => {
      const v = videoRef.current
      if (!v) return
      if (document.hidden) {
        v.pause()
      } else {
        v.play().catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [isImage])

  const classNames = ['km-animated-artwork', className, loaded ? 'is-loaded' : '']
    .filter(Boolean)
    .join(' ')

  if (isImage) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        className={classNames}
        onLoad={() => setLoaded(true)}
      />
    )
  }

  return (
    <video
      ref={videoRef}
      src={src}
      muted
      loop
      playsInline
      autoPlay
      className={classNames}
      onCanPlay={() => {
        setLoaded(true)
        if (!document.hidden && videoRef.current) {
          videoRef.current.play().catch(() => {})
        }
      }}
    />
  )
}
