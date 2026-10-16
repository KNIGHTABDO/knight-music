export interface AnimatedArtwork {
  square?: string
  tall?: string
  kind?: 'video' | 'image'
}

export interface Palette {
  colors: string[]
  primary?: string
  backgroundGradient?: string
}

export interface CachedAnimArtEntry {
  found: boolean
  square?: boolean
  tall?: boolean
  kind?: 'video' | 'image'
  checkedAt: number
  retryAfter?: number
}
