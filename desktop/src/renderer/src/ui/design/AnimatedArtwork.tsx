import { useEffect, useRef, useState } from 'react'
import { useDocumentHidden } from './useDocumentHidden'
import './AnimatedArtwork.css'

export interface AnimatedArtworkViewProps {
  src: string
  className?: string
  kind?: 'video' | 'image'
  /** Freeze on the current frame (e.g. playback paused); hidden documents always freeze. */
  paused?: boolean
}

/**
 * Muted looping animated artwork view (port of AnimatedArtworkView.swift).
 * Uses <video muted loop playsInline autoPlay> for video or <img> for kind image.
 * Fades in on canplay/load, fills parent with object-fit cover, and pauses video when hidden or `paused`.
 * Never routes through Web Audio / AudioContext.
 */
export function AnimatedArtworkView({ src, className, kind, paused = false }: AnimatedArtworkViewProps) {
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

  const hidden = useDocumentHidden()
  const shouldPlay = !hidden && !paused

  useEffect(() => {
    const v = videoRef.current
    if (isImage || !v) return
    if (shouldPlay) v.play().catch(() => {})
    else v.pause()
  }, [isImage, shouldPlay, src])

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
      autoPlay={shouldPlay}
      className={classNames}
      onCanPlay={() => {
        setLoaded(true)
        if (shouldPlay && videoRef.current) {
          videoRef.current.play().catch(() => {})
        }
      }}
    />
  )
}
