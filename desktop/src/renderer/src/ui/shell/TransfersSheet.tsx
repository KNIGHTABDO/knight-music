import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { Song } from '@/core/api/models'
import { downloads, useDownloadStore } from '@/core/downloads/downloads'
import { db } from '@/core/library/db'
import { usePlaybackTransfers } from '@/core/playback/transfers'
import { Artwork } from '../design/Artwork'
import { trackGlassPointer } from '../design/GlassFilters'
import './shellExtras.css'

interface Props {
  isOpen: boolean
  onClose: () => void
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  return `${mb.toFixed(1)} MB`
}

export function TransfersSheet({ isOpen, onClose }: Props) {
  const statuses = useDownloadStore((s) => s.statuses)
  const playbackTransfers = usePlaybackTransfers((s) => s.transfers)
  const [songs, setSongs] = useState<Record<string, Song>>({})

  const activeDownloads = Object.values(statuses).filter(
    (s) => s.state === 'queued' || s.state === 'downloading'
  )
  const totalCount = activeDownloads.length + playbackTransfers.length

  // Auto-close when everything finishes
  useEffect(() => {
    if (isOpen && totalCount === 0) {
      onClose()
    }
  }, [isOpen, totalCount, onClose])

  // Esc key closes modal
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Fetch song details for active items
  useEffect(() => {
    if (!isOpen) return
    const ids = Array.from(
      new Set([
        ...activeDownloads.map((d) => d.songId),
        ...playbackTransfers.map((p) => p.songId)
      ])
    ).filter((id) => !songs[id])

    if (ids.length === 0) return

    let active = true
    void db
      .all<Song>(
        `SELECT * FROM song WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids
      )
      .then((rows) => {
        if (!active || rows.length === 0) return
        setSongs((prev) => {
          const next = { ...prev }
          for (const s of rows) {
            next[s.id] = s
          }
          return next
        })
      })

    return () => {
      active = false
    }
  }, [isOpen, activeDownloads, playbackTransfers, songs])

  if (!isOpen) return null

  return (
    <div className="transfers-sheet-backdrop" onClick={onClose}>
      <div
        className="transfers-sheet-modal glass strong interactive"
        onPointerMove={trackGlassPointer}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfers-title"
      >
        <div className="transfers-sheet-header">
          <h2 id="transfers-title" className="transfers-sheet-title">
            Transfers
          </h2>
          <button
            type="button"
            className="transfers-sheet-close"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="transfers-sheet-body">
          {/* Downloads Section */}
          {activeDownloads.length > 0 && (
            <div className="transfers-section">
              <div className="transfers-section-title">Downloads</div>
              <div className="transfers-list">
                {activeDownloads.map((item) => {
                  const song = songs[item.songId]
                  const isQueued = item.state === 'queued'
                  const progressPct = Math.round(item.progress * 100)
                  const detail = isQueued
                    ? 'Waiting'
                    : `${formatBytes(item.bytes)} • ${progressPct}%`

                  return (
                    <div key={item.songId} className="transfers-row">
                      <div className="transfers-row-art">
                        <Artwork coverArt={song?.coverArt} size={44} radius={6} />
                      </div>
                      <div className="transfers-row-info">
                        <div className="transfers-row-top">
                          <span className="transfers-row-title">
                            {song?.title ?? 'Loading…'}
                          </span>
                        </div>
                        <div className="transfers-bar">
                          <div
                            className={`transfers-bar-fill${isQueued ? ' waiting' : ''}`}
                            style={{ width: isQueued ? '100%' : `${progressPct}%` }}
                          />
                        </div>
                        <div className="transfers-row-sub">
                          {song?.artist ? `${song.artist} • ` : ''}
                          {detail}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="transfers-row-cancel"
                        onClick={() => void downloads.remove([item.songId])}
                        title="Cancel download"
                        aria-label="Cancel download"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Saving for Playback Section */}
          {playbackTransfers.length > 0 && (
            <div className="transfers-section">
              <div className="transfers-section-title">Saving for Playback</div>
              <div className="transfers-list">
                {playbackTransfers.map((item) => {
                  const song = songs[item.songId]
                  const hasTotal = item.totalBytes > 0
                  const fraction = hasTotal ? Math.min(1, item.receivedBytes / item.totalBytes) : 0
                  const progressPct = Math.round(fraction * 100)
                  const detail = item.urgent
                    ? 'For the next AutoMix blend'
                    : !hasTotal
                      ? 'Waiting'
                      : `Up next • ${formatBytes(item.receivedBytes)} / ${formatBytes(item.totalBytes)} • ${progressPct}%`

                  return (
                    <div key={item.songId} className="transfers-row">
                      <div className="transfers-row-art">
                        <Artwork coverArt={song?.coverArt} size={44} radius={6} />
                      </div>
                      <div className="transfers-row-info">
                        <div className="transfers-row-top">
                          <span className="transfers-row-title">{item.title}</span>
                          {item.urgent && (
                            <span className="transfers-badge-automix">AutoMix</span>
                          )}
                        </div>
                        <div className="transfers-bar">
                          <div
                            className={`transfers-bar-fill${!hasTotal ? ' waiting' : ''}`}
                            style={{ width: !hasTotal ? '100%' : `${progressPct}%` }}
                          />
                        </div>
                        <div className="transfers-row-sub">
                          {item.artist ? `${item.artist} • ` : ''}
                          {detail}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
