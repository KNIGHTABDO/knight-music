import { useEffect, useMemo, useState } from 'react'
import { ArrowDown } from 'lucide-react'
import type { Song } from '@/core/api/models'
import { useDownloadStore } from '@/core/downloads/downloads'
import { db } from '@/core/library/db'
import { usePlaybackTransfers } from '@/core/playback/transfers'
import { useUpdateChecker } from '@/core/support/updateChecker'
import { trackGlassPointer } from '../design/GlassFilters'
import { TransfersSheet } from './TransfersSheet'
import './shellExtras.css'

export function TransfersPill() {
  const statuses = useDownloadStore((s) => s.statuses)
  const playbackTransfers = usePlaybackTransfers((s) => s.transfers)

  const updateStatus = useUpdateChecker((s) => s.status)
  const updateRelease = useUpdateChecker((s) => s.release)
  const updateDismissed = useUpdateChecker((s) => s.dismissedVersion)

  const [isSheetOpen, setIsSheetOpen] = useState(false)
  const [firstTitle, setFirstTitle] = useState<string>()

  // Active downloads
  const activeDownloads = useMemo(
    () =>
      Object.values(statuses).filter(
        (s) => s.state === 'queued' || s.state === 'downloading'
      ),
    [statuses]
  )

  const count = activeDownloads.length + playbackTransfers.length

  // Calculate average progress of what is actually transferring
  const fraction = useMemo(() => {
    const running: number[] = []
    for (const d of activeDownloads) {
      if (d.state === 'downloading') {
        running.push(d.progress)
      }
    }
    for (const p of playbackTransfers) {
      if (p.totalBytes > 0) {
        running.push(Math.min(1, p.receivedBytes / p.totalBytes))
      }
    }
    if (running.length === 0) return 0
    return running.reduce((a, b) => a + b, 0) / running.length
  }, [activeDownloads, playbackTransfers])

  // Single item title resolution
  const firstSongId = activeDownloads[0]?.songId ?? playbackTransfers[0]?.songId
  const firstPlaybackTitle = playbackTransfers[0]?.title

  useEffect(() => {
    if (count !== 1) {
      setFirstTitle(undefined)
      return
    }

    if (firstPlaybackTitle) {
      setFirstTitle(firstPlaybackTitle)
      return
    }

    if (!firstSongId) return

    let active = true
    void db
      .get<Song>('SELECT title FROM song WHERE id = ?', [firstSongId])
      .then((s) => {
        if (active && s?.title) {
          setFirstTitle(s.title)
        }
      })

    return () => {
      active = false
    }
  }, [count, firstSongId, firstPlaybackTitle])

  if (count === 0) {
    return null
  }

  const isUpdateBannerVisible =
    updateStatus === 'available' &&
    !!updateRelease &&
    updateRelease.version !== updateDismissed

  const titleText =
    count > 1
      ? `Downloading ${count} songs`
      : firstTitle
        ? `Downloading “${firstTitle}”`
        : 'Downloading…'

  const pct = Math.round(fraction * 100)
  const circumference = 53.4
  const strokeOffset = circumference * (1 - Math.max(fraction, 0.04))

  return (
    <>
      <button
        type="button"
        className={`transfers-pill glass capsule interactive${isUpdateBannerVisible ? ' stacked' : ''}`}
        onPointerMove={trackGlassPointer}
        onClick={() => setIsSheetOpen(true)}
        aria-label={`${count} transfers, ${pct}%`}
      >
        <div className="transfers-pill-ring">
          <svg viewBox="0 0 22 22">
            <circle
              cx="11"
              cy="11"
              r="8.5"
              fill="none"
              stroke="rgba(255, 255, 255, 0.18)"
              strokeWidth="2.5"
            />
            <circle
              cx="11"
              cy="11"
              r="8.5"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeOffset}
            />
          </svg>
          <ArrowDown size={10} strokeWidth={3} className="arrow-icon" />
        </div>

        <span className="transfers-pill-title">{titleText}</span>

        {fraction > 0 && <span className="transfers-pill-pct">{pct}%</span>}
      </button>

      <TransfersSheet isOpen={isSheetOpen} onClose={() => setIsSheetOpen(false)} />
    </>
  )
}
