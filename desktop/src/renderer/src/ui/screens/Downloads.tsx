import { useState } from 'react'
import { Download, Loader2, Music, Play, Trash2, X } from 'lucide-react'
import { router } from '@/app/router'
import type { Song } from '@/core/api/models'
import { downloads, useDownloadStore } from '@/core/downloads/downloads'
import { formatBytes } from '@/core/downloads/storage'
import { useLiveQuery } from '@/core/library/db'
import { player, useCurrentSong } from '@/core/playback/playerEngine'
import { Artwork } from '../design/Artwork'
import { formatTime } from '../design/format'
import { Page } from '../design/Page'
import './downloads.css'

interface DownloadedSongRow extends Song {
  downloadBytes: number
  downloadPath?: string
}

interface AlbumGroup {
  albumId: string
  albumName: string
  artist: string
  coverArt?: string | null
  songs: DownloadedSongRow[]
  totalBytes: number
}

export function Downloads() {
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false)
  const currentSong = useCurrentSong()

  // In-memory active jobs
  const allStatuses = useDownloadStore((s) => s.statuses)
  const activeJobs = Object.values(allStatuses).filter(
    (s) => s.state === 'queued' || s.state === 'downloading'
  )

  // Downloaded songs from SQLite
  const downloadedSongs = useLiveQuery<DownloadedSongRow[]>(
    async () => {
      return (
        window.km?.db?.all<DownloadedSongRow>(
          `SELECT song.*, download.bytes AS downloadBytes, download.relativePath AS downloadPath
           FROM download
           JOIN song ON song.id = download.songId
           WHERE download.state = 'done'
           ORDER BY song.album COLLATE NOCASE ASC, song.discNumber ASC, song.track ASC`
        ) ?? []
      )
    },
    ['download', 'song'],
    []
  )

  // Group by album
  const albums: AlbumGroup[] = []
  if (downloadedSongs) {
    const map = new Map<string, AlbumGroup>()
    for (const song of downloadedSongs) {
      const key = song.albumId || song.album || 'unknown'
      let group = map.get(key)
      if (!group) {
        group = {
          albumId: song.albumId || '',
          albumName: song.album || 'Unknown Album',
          artist: song.artist || 'Unknown Artist',
          coverArt: song.coverArt,
          songs: [],
          totalBytes: 0
        }
        map.set(key, group)
        albums.push(group)
      }
      group.songs.push(song)
      group.totalBytes += song.downloadBytes || song.size || 0
    }
  }

  const totalBytes =
    downloadedSongs?.reduce((acc, s) => acc + (s.downloadBytes || s.size || 0), 0) ??
    downloads.totalBytes()

  const hasContent = activeJobs.length > 0 || (downloadedSongs && downloadedSongs.length > 0)

  return (
    <Page
      title="Downloads"
      toolbar={
        hasContent ? (
          <div className="downloads-header-actions">
            <span className="downloads-total-pill">{formatBytes(totalBytes)}</span>
            <button
              className="glass-button small tinted"
              onClick={() => setShowRemoveConfirm(true)}
            >
              <Trash2 size={15} />
              <span>Remove All</span>
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="downloads-container">
        {/* Active Jobs Section */}
        {activeJobs.length > 0 && (
          <section className="downloads-section">
            <h2 className="section-header">Active Downloads ({activeJobs.length})</h2>
            <div className="downloads-jobs-list">
              {activeJobs.map((job) => {
                const song = downloadedSongs?.find((s) => s.id === job.songId)
                const isDownloading = job.state === 'downloading'
                const percent = Math.round((job.progress || 0) * 100)

                return (
                  <div key={job.songId} className="downloads-job-card">
                    <div className="downloads-job-icon">
                      {isDownloading ? <Loader2 size={20} className="spin" /> : <Music size={20} />}
                    </div>
                    <div className="downloads-job-info">
                      <div className="downloads-job-title">
                        {song?.title || `Song ${job.songId}`}
                      </div>
                      <div className="downloads-job-sub">
                        <span>
                          {isDownloading
                            ? `${percent}% • ${formatBytes(job.bytes)}`
                            : 'Waiting in queue…'}
                        </span>
                        {song?.artist && <span>{song.artist}</span>}
                      </div>
                      {isDownloading && (
                        <div className="downloads-progress-track">
                          <div
                            className="downloads-progress-fill"
                            style={{ width: `${Math.max(4, percent)}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <button
                      className="downloads-job-cancel"
                      onClick={() => void downloads.cancel([job.songId])}
                      title="Cancel download"
                      aria-label="Cancel download"
                    >
                      <X size={16} />
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Downloaded Songs Grouped by Album */}
        {albums.length > 0 && (
          <section className="downloads-section">
            <h2 className="section-header">Downloaded Music</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {albums.map((album) => (
                <div key={album.albumId || album.albumName} className="downloads-album-card">
                  <div className="downloads-album-header">
                    <div className="downloads-album-art">
                      <Artwork coverArt={album.coverArt} size={48} radius={8} />
                    </div>
                    <div className="downloads-album-meta">
                      <div
                        className="downloads-album-name"
                        style={{ cursor: album.albumId ? 'pointer' : 'default' }}
                        onClick={() => {
                          if (album.albumId) {
                            router.push({ kind: 'album', id: album.albumId })
                          }
                        }}
                      >
                        {album.albumName}
                      </div>
                      <div className="downloads-album-artist">
                        {album.artist} • {album.songs.length}{' '}
                        {album.songs.length === 1 ? 'song' : 'songs'}
                      </div>
                    </div>
                    <div className="downloads-album-actions">
                      <span>{formatBytes(album.totalBytes)}</span>
                      <button
                        className="glass-button icon small"
                        onClick={() => player.play(album.songs, 0)}
                        title="Play Album"
                        aria-label="Play Album"
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                      <button
                        className="glass-button icon small"
                        onClick={() =>
                          void downloads.remove(album.songs.map((s) => s.id))
                        }
                        title="Remove Album Downloads"
                        aria-label="Remove Album Downloads"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="downloads-album-songs">
                    {album.songs.map((song, idx) => {
                      const isActive = currentSong?.id === song.id
                      return (
                        <div
                          key={song.id}
                          className={`downloads-song-item${isActive ? ' active' : ''}`}
                          onClick={() => player.play(album.songs, idx)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            // Context menu action: quick remove
                            if (window.confirm(`Remove "${song.title}" from downloads?`)) {
                              void downloads.remove([song.id])
                            }
                          }}
                          role="button"
                        >
                          <div className="downloads-song-left">
                            <span className="downloads-song-track">{song.track ?? idx + 1}</span>
                            <span className="downloads-song-title">{song.title}</span>
                          </div>
                          <div className="downloads-song-right">
                            <span>{formatBytes(song.downloadBytes || song.size || 0)}</span>
                            <span>{formatTime(song.duration)}</span>
                            <button
                              className="downloads-job-cancel"
                              onClick={(e) => {
                                e.stopPropagation()
                                void downloads.remove([song.id])
                              }}
                              title="Remove Download"
                              aria-label="Remove Download"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Empty State */}
        {!hasContent && (
          <div className="downloads-empty">
            <div className="downloads-empty-icon">
              <Download size={32} />
            </div>
            <div className="downloads-empty-title">No Downloads</div>
            <div className="downloads-empty-desc">
              Songs and albums you download for offline listening will appear here.
            </div>
          </div>
        )}
      </div>

      {/* In-app Remove All Confirmation Modal */}
      {showRemoveConfirm && (
        <div
          className="settings-modal-backdrop"
          onClick={() => setShowRemoveConfirm(false)}
        >
          <div
            className="settings-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="settings-modal-title">Remove All Downloads?</h3>
            <p className="settings-modal-desc">
              All downloaded songs ({formatBytes(totalBytes)}) will be deleted from this device.
            </p>
            <div className="settings-modal-actions">
              <button
                className="settings-btn cancel"
                onClick={() => setShowRemoveConfirm(false)}
              >
                Cancel
              </button>
              <button
                className="settings-btn destructive"
                onClick={() => {
                  void downloads.removeAll()
                  setShowRemoveConfirm(false)
                }}
              >
                Remove All
              </button>
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
