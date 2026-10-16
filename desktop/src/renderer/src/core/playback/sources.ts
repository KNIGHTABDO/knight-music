// Source resolution: resolves songs to downloaded, cached, or streaming URLs, and formats stream info labels.
import type { AudioSource, Song } from '../api/models'
import { localFileURL } from '../downloads/downloads'
import { streamCache } from './streamCache'
import { settings } from '../support/settings'
import { useApp } from '@/app/appModel'

export interface ResolvedSource {
  url: string
  source: AudioSource
  streamInfo: string
  qualityKey?: string
}

export function formatStreamInfo(
  kind: AudioSource,
  song: Song,
  quality?: { maxBitRate?: number; format?: string }
): string {
  if (kind === 'radio') return 'Live Radio'

  let prefix: string
  switch (kind) {
    case 'downloaded':
      prefix = 'Downloaded'
      break
    case 'cached':
      prefix = 'Cached'
      break
    default:
      prefix = 'Streaming'
      break
  }

  let format: string | undefined
  let bitrate: number | undefined

  if (kind === 'downloaded') {
    format = song.suffix ?? undefined
    bitrate = song.bitRate ?? undefined
  } else if (quality?.maxBitRate && (song.bitRate ?? Infinity) > quality.maxBitRate) {
    format = quality.format || 'mp3'
    bitrate = quality.maxBitRate
  } else {
    format = song.suffix ?? undefined
    bitrate = song.bitRate ?? undefined
  }

  const parts = [prefix]
  if (format && format.trim().length > 0) {
    parts.push(format.toUpperCase())
  }
  if (bitrate && bitrate > 0) {
    parts.push(`${bitrate} kbps`)
  }

  return parts.join(' • ')
}

export function resolveSource(song: Song): ResolvedSource | undefined {
  // 1. Downloaded file (km-file:// URL from downloads store)
  const downloadedUrl = localFileURL(song.id)
  if (downloadedUrl) {
    return {
      url: downloadedUrl,
      source: 'downloaded',
      streamInfo: formatStreamInfo('downloaded', song)
    }
  }

  // 2. Stream cache file (km-file:// URL from stream cache)
  const cachedUrl = streamCache.cachedFileURL(song.id)
  if (cachedUrl) {
    const q = streamCache.getQuality(song.id)
    return {
      url: cachedUrl,
      source: 'cached',
      streamInfo: formatStreamInfo('cached', song, q)
    }
  }

  // 3. Streaming URL via SubsonicClient
  const client = useApp.getState().client
  if (!client) return undefined

  const s = settings()
  const maxBitRate = s.maxBitRate > 0 ? s.maxBitRate : undefined
  const format = s.format ? s.format : undefined
  const qualityKey = maxBitRate ? `${format ?? 'mp3'}@${maxBitRate}` : 'raw'

  const streamUrl = client.streamURL(song.id, maxBitRate, format)
  return {
    url: streamUrl,
    source: 'streaming',
    streamInfo: formatStreamInfo('streaming', song, { maxBitRate, format }),
    qualityKey
  }
}

export function isSongLocal(songId: string): boolean {
  return localFileURL(songId) !== undefined || streamCache.contains(songId)
}

export function getLocalAudioURL(songId: string): string | undefined {
  return localFileURL(songId) ?? streamCache.cachedFileURL(songId)
}

