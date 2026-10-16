import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { router } from '@/app/router'
import { downloads } from '@/core/downloads/downloads'
import { formatBytes, type AlbumStorage } from '@/core/downloads/storage'
import { useLiveQuery } from '@/core/library/db'
import { streamCache } from '@/core/playback/streamCache'
import { log } from '@/core/support/log'
import { updateSettings, useSettings } from '@/core/support/settings'
import { errorMessage, toast } from '@/core/support/toasts'
import { Artwork } from '../../design/Artwork'
import { Page } from '../../design/Page'
import './settings.css'

const cacheLimitOptions = [
  { label: '512 MB', value: 512 },
  { label: '1 GB', value: 1024 },
  { label: '2 GB', value: 2048 },
  { label: '5 GB', value: 5120 },
  { label: '10 GB', value: 10240 }
]

export function StoragePage() {
  const s = useSettings()

  const [streamCacheBytes, setStreamCacheBytes] = useState(0)
  const [showClearCacheModal, setShowClearCacheModal] = useState(false)
  const [showDeleteDownloadsModal, setShowDeleteDownloadsModal] = useState(false)

  // Stream cache size
  useEffect(() => {
    let cancelled = false
    const fetchCacheSize = async () => {
      try {
        if (streamCache && typeof streamCache.sizeBytes === 'function') {
          const bytes = await streamCache.sizeBytes()
          if (!cancelled) setStreamCacheBytes(bytes)
        }
      } catch (e) {
        log.error(`streamCache.sizeBytes: ${errorMessage(e)}`, 'storage')
      }
    }
    void fetchCacheSize()
    return () => {
      cancelled = true
    }
  }, [])

  // Downloaded albums breakdown
  const albumBreakdown = useLiveQuery<AlbumStorage[]>(
    async () => {
      return (
        window.km?.db?.all<AlbumStorage>(
          `SELECT song.albumId AS albumId,
                  MAX(song.album) AS albumName,
                  MAX(song.artist) AS artist,
                  MAX(song.coverArt) AS coverArt,
                  COUNT(*) AS songCount,
                  COALESCE(SUM(download.bytes), 0) AS bytes
           FROM download
           JOIN song ON song.id = download.songId
           WHERE download.state = 'done' AND song.albumId IS NOT NULL
           GROUP BY song.albumId
           ORDER BY bytes DESC`
        ) ?? []
      )
    },
    ['download', 'song'],
    []
  )

  const downloadedSongCount = useLiveQuery<number>(
    async () => {
      const row = await window.km?.db?.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM download WHERE state = 'done'`
      )
      return row?.c ?? 0
    },
    ['download'],
    []
  )

  const downloadTotalBytes =
    albumBreakdown?.reduce((acc, a) => acc + (a.bytes || 0), 0) ?? downloads.totalBytes()

  const handleClearStreamCache = async () => {
    try {
      if (streamCache && typeof streamCache.clear === 'function') {
        await streamCache.clear()
        setStreamCacheBytes(0)
        toast('Stream cache cleared', 'info')
      }
    } catch (e) {
      toast(`Failed to clear stream cache: ${errorMessage(e)}`, 'error')
    } finally {
      setShowClearCacheModal(false)
    }
  }

  const handleDeleteAllDownloads = async () => {
    try {
      await downloads.removeAll()
      toast('All downloads removed', 'info')
    } catch (e) {
      toast(`Failed to remove downloads: ${errorMessage(e)}`, 'error')
    } finally {
      setShowDeleteDownloadsModal(false)
    }
  }

  const handleDeleteAlbum = async (albumId: string) => {
    try {
      const rows = await window.km?.db?.all<{ songId: string }>(
        `SELECT download.songId FROM download
         JOIN song ON song.id = download.songId
         WHERE song.albumId = ?`,
        [albumId]
      )
      if (rows && rows.length > 0) {
        await downloads.remove(rows.map((r) => r.songId))
        toast('Album downloads removed', 'info')
      }
    } catch (e) {
      toast(`Failed to remove album downloads: ${errorMessage(e)}`, 'error')
    }
  }

  return (
    <Page title="Storage">
      <div className="settings-container">
        {/* Storage Usage */}
        <div className="settings-section">
          <div className="settings-section-title">Storage Usage</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Downloads</span>
              <span className="settings-row-right">
                {formatBytes(downloadTotalBytes)} ({downloadedSongCount ?? 0}{' '}
                {downloadedSongCount === 1 ? 'song' : 'songs'})
              </span>
            </div>
            <div className="settings-row">
              <span>Stream Cache</span>
              <span className="settings-row-right">{formatBytes(streamCacheBytes)}</span>
            </div>
          </div>
        </div>

        {/* Stream Cache Limit */}
        <div className="settings-section">
          <div className="settings-section-title">Stream Cache Limit</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Limit</span>
              <select
                className="settings-select"
                value={s.streamCacheLimitMB}
                onChange={(e) =>
                  updateSettings({ streamCacheLimitMB: Number(e.target.value) })
                }
              >
                {cacheLimitOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="settings-section-footer">
            When the stream cache exceeds this limit, older songs are evicted automatically.
          </div>
        </div>

        {/* Storage Actions */}
        <div className="settings-section">
          <div className="settings-group">
            <button
              className="settings-row destructive"
              onClick={() => setShowClearCacheModal(true)}
            >
              Clear Stream Cache
            </button>
            <button
              className="settings-row destructive"
              onClick={() => setShowDeleteDownloadsModal(true)}
            >
              Delete All Downloads
            </button>
          </div>
          <div className="settings-section-footer">
            Cached album covers and animated artwork videos will be deleted and re-downloaded as needed.
          </div>
        </div>

        {/* Downloads by Album */}
        <div className="settings-section">
          <div className="settings-section-title">Downloads by Album</div>
          <div className="settings-group">
            {!albumBreakdown || albumBreakdown.length === 0 ? (
              <div className="settings-row" style={{ color: 'var(--label-2)' }}>
                No downloaded albums
              </div>
            ) : (
              albumBreakdown.map((item) => (
                <div key={item.albumId} className="settings-row" style={{ padding: '8px 16px' }}>
                  <div className="settings-row-left" style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ width: 40, height: 40, borderRadius: 6, overflow: 'hidden', flex: 'none' }}>
                      <Artwork coverArt={item.coverArt} size={40} radius={6} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        className="settings-row-title"
                        style={{
                          cursor: 'pointer',
                          textOverflow: 'ellipsis',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap'
                        }}
                        onClick={() => router.push({ kind: 'album', id: item.albumId })}
                      >
                        {item.albumName || 'Unknown Album'}
                      </div>
                      <div className="settings-row-subtitle">
                        {item.artist || 'Unknown Artist'} • {item.songCount}{' '}
                        {item.songCount === 1 ? 'song' : 'songs'}
                      </div>
                    </div>
                  </div>

                  <div className="settings-row-right">
                    <span>{formatBytes(item.bytes)}</span>
                    <button
                      className="downloads-job-cancel"
                      onClick={() => void handleDeleteAlbum(item.albumId)}
                      title="Delete Album"
                      aria-label="Delete Album"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Clear Cache Confirmation */}
      {showClearCacheModal && (
        <div className="settings-modal-backdrop" onClick={() => setShowClearCacheModal(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Clear Stream Cache?</h3>
            <p className="settings-modal-desc">
              All streamed audio cached on disk will be deleted.
            </p>
            <div className="settings-modal-actions">
              <button
                className="settings-btn cancel"
                onClick={() => setShowClearCacheModal(false)}
              >
                Cancel
              </button>
              <button className="settings-btn destructive" onClick={() => void handleClearStreamCache()}>
                Clear Cache
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete All Downloads Confirmation */}
      {showDeleteDownloadsModal && (
        <div className="settings-modal-backdrop" onClick={() => setShowDeleteDownloadsModal(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Delete All Downloads?</h3>
            <p className="settings-modal-desc">
              All downloaded songs ({formatBytes(downloadTotalBytes)}) will be removed from this device.
            </p>
            <div className="settings-modal-actions">
              <button
                className="settings-btn cancel"
                onClick={() => setShowDeleteDownloadsModal(false)}
              >
                Cancel
              </button>
              <button className="settings-btn destructive" onClick={() => void handleDeleteAllDownloads()}>
                Delete All
              </button>
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
