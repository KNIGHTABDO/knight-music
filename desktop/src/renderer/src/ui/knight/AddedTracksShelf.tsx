import React, { useEffect, useState } from 'react'
import { Clock, Play, RotateCw } from 'lucide-react'
import type { Song } from '@/core/api/models'
import { player } from '@/core/playback/playerEngine'
import { Artwork } from '@/ui/design/Artwork'
import { arrivalWatcher, matchesTrack } from '@/core/hermes/arrivalWatcher'
import type { AddedTrack } from '@/core/hermes/knightAddedParser'
import type { KnightMessage } from '@/core/hermes/conversationStore'
import { songLookup } from '@/core/hermes/songLookup'

interface AddedTracksShelfProps {
  conversationId: string
  message: KnightMessage
}

export const AddedTracksShelf = React.memo(function AddedTracksShelf({
  conversationId,
  message
}: AddedTracksShelfProps) {
  const [status, setStatus] = useState<string | undefined>(
    arrivalWatcher.getImportStatus(message.id)
  )
  const [matchedSongs, setMatchedSongs] = useState<Song[]>([])

  useEffect(() => {
    // Initial fetch of matched songs from DB by message.matchedSongIds
    if (message.matchedSongIds.length > 0) {
      void songLookup.getByIds(message.matchedSongIds).then((songs) => {
        setMatchedSongs(songs)
      })
    }
  }, [message.matchedSongIds])

  useEffect(() => {
    // Subscribe to watcher updates
    const unsubscribe = arrivalWatcher.subscribe(() => {
      setStatus(arrivalWatcher.getImportStatus(message.id))
      const memoryMatched = arrivalWatcher.getMatchedSongs(message.id)
      if (memoryMatched.length > 0) {
        setMatchedSongs((prev) => {
          const map = new Map<string, Song>()
          for (const s of prev) map.set(s.id, s)
          for (const s of memoryMatched) map.set(s.id, s)
          return Array.from(map.values())
        })
      }
    })
    return unsubscribe
  }, [message.id])

  const remainingTracks = message.addedTracks.filter((track: AddedTrack) => {
    return !matchedSongs.some((song) => matchesTrack(track, song))
  })

  const isScanning = status?.includes('Still') ?? false
  const isNotFound = status === 'Not found yet'

  const handleCheckAgain = () => {
    arrivalWatcher.watch(conversationId, message.id, message.addedTracks)
  }

  return (
    <div className="knight-tracks-shelf">
      {status && !isNotFound && (
        <div className="knight-shelf-status">
          {isScanning ? (
            <Clock size={12} style={{ color: 'var(--label-2)' }} />
          ) : (
            <div className="settings-spinner" style={{ width: 12, height: 12, borderWidth: 1.5 }} />
          )}
          <span>{status}</span>
        </div>
      )}

      <div className="knight-shelf-cards">
        {/* Matched Songs Cards */}
        {matchedSongs.map((song) => (
          <div key={song.id} className="knight-track-card">
            <div className="knight-track-artwork">
              <Artwork coverArt={song.coverArt} size={64} radius={8} />
            </div>

            <div className="knight-track-meta">
              <span className="knight-track-title">{song.title}</span>
              <span className="knight-track-artist">{song.artist ?? ''}</span>

              <div className="knight-track-actions">
                <button
                  type="button"
                  className="glass-button small prominent"
                  onClick={() => player.play([song], 0, false)}
                  style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                >
                  <Play size={10} fill="currentColor" />
                  <span>Play</span>
                </button>

                <button
                  type="button"
                  className="glass-button small"
                  onClick={() => player.enqueue([song], true)}
                  style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                >
                  <span>Play Next</span>
                </button>
              </div>
            </div>
          </div>
        ))}

        {/* Unmatched / Placeholder Cards */}
        {remainingTracks.map((track) => (
          <div key={track.id} className="knight-track-card">
            <div className="knight-track-artwork">
              <Artwork coverArt={null} size={64} radius={8} />
            </div>

            <div className="knight-track-meta">
              <span className="knight-track-title">{track.title}</span>
              <span className="knight-track-artist">{track.artist}</span>

              <div className="knight-track-actions">
                {isNotFound ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--label-2)' }}>Not found yet</span>
                    <button
                      type="button"
                      className="glass-button small"
                      onClick={handleCheckAgain}
                      style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                    >
                      <RotateCw size={11} />
                      <span>Check again</span>
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div
                      className="settings-spinner"
                      style={{ width: 12, height: 12, borderWidth: 1.5 }}
                    />
                    <span style={{ fontSize: 12, color: 'var(--label-2)' }}>Importing…</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
})
