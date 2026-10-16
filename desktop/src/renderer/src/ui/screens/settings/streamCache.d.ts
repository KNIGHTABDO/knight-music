declare module '@/core/playback/streamCache' {
  export interface StreamCache {
    clear(): Promise<void> | void
    sizeBytes(): Promise<number> | number
    cachedFileURL?(songId: string): string | undefined
    totalBytes?: number
  }
  export const streamCache: StreamCache
}
