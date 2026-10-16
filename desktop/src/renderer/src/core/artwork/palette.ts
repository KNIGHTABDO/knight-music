import { useEffect, useSyncExternalStore } from 'react'
import { useApp } from '@/app/appModel'
import type { SubsonicClient } from '../api/subsonic'
import { log } from '../support/log'
import type { Palette } from './types'
import { FALLBACK_COLORS, quantizePalette, type RGB } from './colorQuantizer'

export type { Palette }

export const FALLBACK_PALETTE: Palette = {
  colors: FALLBACK_COLORS,
  primary: FALLBACK_COLORS[0],
  backgroundGradient: `linear-gradient(135deg, ${FALLBACK_COLORS.join(', ')}, rgba(0, 0, 0, 0.92))`
}

class LRUCache<K, V> {
  private map = new Map<K, V>()
  constructor(private readonly limit: number) {}

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined
    const val = this.map.get(key)!
    this.map.delete(key)
    this.map.set(key, val)
    return val
  }

  set(key: K, val: V): void {
    if (this.map.has(key)) {
      this.map.delete(key)
    } else if (this.map.size >= this.limit) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    this.map.set(key, val)
  }

  has(key: K): boolean {
    return this.map.has(key)
  }
}

const paletteCache = new LRUCache<string, Palette>(200)
const inflight = new Map<string, Promise<Palette>>()
const listeners = new Map<string, Set<() => void>>()

export function getCachedPalette(coverArt: string): Palette | undefined {
  return paletteCache.get(coverArt)
}

export function subscribePalette(coverArt: string, callback: () => void): () => void {
  if (!coverArt) return () => {}
  let set = listeners.get(coverArt)
  if (!set) {
    set = new Set()
    listeners.set(coverArt, set)
  }
  set.add(callback)
  return () => {
    const s = listeners.get(coverArt)
    if (s) {
      s.delete(callback)
      if (s.size === 0) listeners.delete(coverArt)
    }
  }
}

function notifyPalette(coverArt: string): void {
  const set = listeners.get(coverArt)
  if (set) {
    for (const cb of set) {
      cb()
    }
  }
}

function extractRgb(imgData: ImageData): RGB[] {
  const pixels: RGB[] = []
  const data = imgData.data
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255
    pixels.push({
      r: (data[i] / 255) * a,
      g: (data[i + 1] / 255) * a,
      b: (data[i + 2] / 255) * a
    })
  }
  return pixels
}

/**
 * Loads cover art downsampled to 24x24 on an OffscreenCanvas.
 * Checks for CORS; if canvas is tainted, falls back to fetching bytes and createImageBitmap(blob).
 */
async function loadPixels(url: string): Promise<RGB[] | null> {
  // 1. Try HTMLImageElement with crossOrigin anonymous
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true)
      img.onerror = () => resolve(false)
      img.src = url
    })
    if (loaded) {
      const canvas = new OffscreenCanvas(24, 24)
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(img, 0, 0, 24, 24)
        try {
          const imgData = ctx.getImageData(0, 0, 24, 24)
          return extractRgb(imgData)
        } catch {
          // Canvas tainted: fall back to byte fetch
        }
      }
    }
  } catch {
    // Proceed to fallback
  }

  // 2. Fallback: fetch bytes and createImageBitmap(blob)
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    const bitmap = await createImageBitmap(blob)
    const canvas = new OffscreenCanvas(24, 24)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close()
      return null
    }
    ctx.drawImage(bitmap, 0, 0, 24, 24)
    const imgData = ctx.getImageData(0, 0, 24, 24)
    bitmap.close()
    return extractRgb(imgData)
  } catch (e) {
    log.error(`loadPixels failed for ${url}: ${e}`, 'artwork')
    return null
  }
}

/**
 * Resolves a palette for the given coverArt id, memoized in an LRU 200 cache.
 */
export async function resolvePalette(coverArt: string, client: SubsonicClient): Promise<Palette> {
  if (paletteCache.has(coverArt)) {
    return paletteCache.get(coverArt)!
  }

  const existing = inflight.get(coverArt)
  if (existing) return existing

  const promise = (async (): Promise<Palette> => {
    const url = client.coverArtURL(coverArt, 64)
    const pixels = await loadPixels(url)
    const colors = pixels ? quantizePalette(pixels) : FALLBACK_COLORS
    const palette: Palette = {
      colors,
      primary: colors[0],
      backgroundGradient: `linear-gradient(135deg, ${colors.join(', ')}, rgba(0, 0, 0, 0.92))`
    }
    paletteCache.set(coverArt, palette)
    notifyPalette(coverArt)
    return palette
  })()

  inflight.set(coverArt, promise)
  try {
    return await promise
  } finally {
    inflight.delete(coverArt)
  }
}

/**
 * Dominant colors from artwork, darkest-safe for backgrounds, as CSS colors (port of ArtworkPalette.swift).
 * Memoized per coverArt with LRU 200 cache. Re-renders when ready.
 */
export function usePalette(coverArt?: string | null): Palette | undefined {
  const client = useApp((s) => s.client)
  const id = coverArt ?? ''

  const palette = useSyncExternalStore(
    (callback) => (id ? subscribePalette(id, callback) : () => {}),
    () => (id ? getCachedPalette(id) : undefined)
  )

  useEffect(() => {
    if (!id || !client) return
    void resolvePalette(id, client)
  }, [id, client])

  return palette
}
