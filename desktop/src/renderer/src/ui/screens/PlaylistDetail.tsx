import { Play, Shuffle, MoreHorizontal, Pencil, AlignLeft, Download, Trash, GripVertical } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { getSyncEngine, useApp } from '@/app/appModel'
import { router } from '@/app/router'
import type { Song } from '@/core/api/models'
import { downloads } from '@/core/downloads/downloads'
import { collectionQueries } from '@/core/library/collectionQueries'
import { useLiveQuery } from '@/core/library/db'
import {
  deletePlaylistAction,
  renamePlaylistAction,
  reorderPlaylistEntriesAction,
  updatePlaylistDescriptionAction
} from '@/core/library/playlistActions'
import { player } from '@/core/playback/playerEngine'
import { log } from '@/core/support/log'
import { errorMessage, toast } from '@/core/support/toasts'
import { Artwork } from '../design/Artwork'
import { Page } from '../design/Page'
import { SongRow } from '../design/SongRow'
import '@/styles/collections.css'

function formatSongsAndDuration(count: number, seconds: number): string {
  const songsLabel = count === 1 ? '1 song' : `${count} songs`
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return songsLabel
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h > 0) {
    return `${songsLabel}, ${h} hr ${m} min`
  }
  return `${songsLabel}, ${m} min`
}

export function PlaylistDetail({ id }: { id: string }) {
  const client = useApp((s) => s.client)

  const playlist = useLiveQuery(() => collectionQueries.playlist(id), ['playlist'], [id])
  const songs = useLiveQuery(() => collectionQueries.playlistSongs(id), ['playlistEntry', 'song'], [id]) ?? []
  const playAt = useCallback((index: number) => player.play(songs, index), [songs])

  // Background refresh on mount without blocking
  useEffect(() => {
    getSyncEngine()
      ?.refreshPlaylist(id)
      .catch((e) => {
        log.error(`Background playlist refresh failed: ${errorMessage(e)}`, 'playlists')
      })
  }, [id])

  // Dialog & Menu states
  const [showMoreMenu, setShowMoreMenu] = useState(false)
  const [showRenameDialog, setShowRenameDialog] = useState(false)
  const [renamedName, setRenamedName] = useState('')

  const [showDescDialog, setShowDescDialog] = useState(false)
  const [descriptionText, setDescriptionText] = useState('')

  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  // Drag-and-drop state via Pointer Events
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const dragContainerRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(e.target as Node) &&
        menuButtonRef.current &&
        !menuButtonRef.current.contains(e.target as Node)
      ) {
        setShowMoreMenu(false)
      }
    }
    if (showMoreMenu) {
      document.addEventListener('pointerdown', handleOutsideClick)
    }
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
    }
  }, [showMoreMenu])

  const totalDuration = useMemo(
    () => songs.reduce((acc, s) => acc + (s.duration ?? 0), 0),
    [songs]
  )

  const coverArt = playlist?.coverArt || songs[0]?.coverArt

  const handleRename = async () => {
    if (!client) return
    const name = renamedName.trim()
    if (!name) return

    try {
      await renamePlaylistAction(client, id, name)
      toast('Playlist Renamed')
      setShowRenameDialog(false)
    } catch (e) {
      log.error(`Rename playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not rename playlist: ${errorMessage(e)}`, 'error')
    }
  }

  const handleUpdateDescription = async () => {
    if (!client) return
    try {
      await updatePlaylistDescriptionAction(client, id, descriptionText.trim())
      toast('Description Updated')
      setShowDescDialog(false)
    } catch (e) {
      log.error(`Update description failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not update description: ${errorMessage(e)}`, 'error')
    }
  }

  const handleDelete = async () => {
    if (!client) return
    setIsDeleting(true)
    try {
      await deletePlaylistAction(client, id)
      toast('Playlist Deleted')
      setShowDeleteDialog(false)
      router.pop()
    } catch (e) {
      log.error(`Delete playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not delete playlist: ${errorMessage(e)}`, 'error')
    } finally {
      setIsDeleting(false)
    }
  }

  const handleDownloadAll = () => {
    if (songs.length === 0) return
    void downloads.download(songs)
    toast('Downloading Playlist')
    setShowMoreMenu(false)
  }

  // Pointer drag event handlers
  const handlePointerDown = (index: number, e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    setDraggedIndex(index)
    setDragOverIndex(index)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (draggedIndex === null) return
    const elem = document.elementFromPoint(e.clientX, e.clientY)
    const rowWrap = elem?.closest('[data-playlist-index]') as HTMLElement | null
    if (rowWrap) {
      const idx = Number(rowWrap.getAttribute('data-playlist-index'))
      if (!Number.isNaN(idx) && idx !== dragOverIndex) {
        setDragOverIndex(idx)
      }
    }
  }

  const handlePointerUp = async (e: React.PointerEvent<HTMLSpanElement>) => {
    if (draggedIndex === null) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Ignored if capture already lost
    }
    const from = draggedIndex
    const to = dragOverIndex
    setDraggedIndex(null)
    setDragOverIndex(null)

    if (from !== null && to !== null && from !== to && client) {
      try {
        await reorderPlaylistEntriesAction(client, id, from, to)
      } catch (err) {
        log.error(`Reorder failed: ${errorMessage(err)}`, 'playlists')
        toast(`Could not reorder playlist: ${errorMessage(err)}`, 'error')
      }
    }
  }

  if (!playlist) {
    return <Page><p className="secondary empty-note">Loading playlist…</p></Page>
  }

  return (
    <Page>
      <header className="playlist-detail-header">
        <div className="playlist-detail-art">
          <Artwork coverArt={coverArt} size={240} radius="var(--r-card)" />
        </div>
        <div className="playlist-detail-meta">
          <h1 className="playlist-detail-title">{playlist.name}</h1>
          {playlist.owner && <div className="playlist-detail-owner">Created by {playlist.owner}</div>}
          <div className="playlist-detail-stats">
            {formatSongsAndDuration(songs.length, totalDuration)}
          </div>
          {playlist.comment && <div className="playlist-detail-comment">{playlist.comment}</div>}

          <div className="playlist-detail-actions">
            <button
              className="glass-button tinted"
              onClick={() => player.play(songs, 0)}
              disabled={songs.length === 0}
            >
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button
              className="glass-button tinted"
              onClick={() => player.play(songs, 0, true)}
              disabled={songs.length === 0}
            >
              <Shuffle size={18} /> Shuffle
            </button>

            {/* ••• Menu button */}
            <div style={{ position: 'relative' }}>
              <button
                ref={menuButtonRef}
                className="glass-button icon"
                onClick={() => setShowMoreMenu((prev) => !prev)}
                aria-label="Playlist options"
              >
                <MoreHorizontal size={20} />
              </button>

              {showMoreMenu && (
                <div
                  ref={moreMenuRef}
                  className="context-menu-popover glass strong"
                  style={{ top: '50px', left: 0 }}
                >
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setShowMoreMenu(false)
                      setRenamedName(playlist.name)
                      setShowRenameDialog(true)
                    }}
                  >
                    <Pencil size={15} /> Rename
                  </button>
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setShowMoreMenu(false)
                      setDescriptionText(playlist.comment || '')
                      setShowDescDialog(true)
                    }}
                  >
                    <AlignLeft size={15} /> Edit Description
                  </button>
                  <button
                    className="context-menu-item"
                    onClick={handleDownloadAll}
                    disabled={songs.length === 0}
                  >
                    <Download size={15} /> Download All
                  </button>
                  <div className="context-menu-divider" />
                  <button
                    className="context-menu-item destructive"
                    onClick={() => {
                      setShowMoreMenu(false)
                      setShowDeleteDialog(true)
                    }}
                  >
                    <Trash size={15} /> Delete Playlist
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Song List with Drag-and-Drop */}
      <div className="song-list" ref={dragContainerRef}>
        {songs.map((song: Song, index: number) => {
          const isDraggingThis = draggedIndex === index
          const isDragOverTop = dragOverIndex === index && draggedIndex !== null && draggedIndex > index
          const isDragOverBottom = dragOverIndex === index && draggedIndex !== null && draggedIndex < index

          return (
            <div
              key={`${index}-${song.id}`}
              data-playlist-index={index}
              className={`playlist-song-row-wrap${isDraggingThis ? ' dragging' : ''}${
                isDragOverTop ? ' drag-over-top' : ''
              }${isDragOverBottom ? ' drag-over-bottom' : ''}`}
            >
              <span
                className="drag-handle"
                onPointerDown={(e) => handlePointerDown(index, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                title="Drag to reorder"
              >
                <GripVertical size={16} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <SongRow
                  song={song}
                  showArtwork
                  index={index}
                  onPlay={playAt}
                  menu={{ playlistId: id }}
                />
              </div>
            </div>
          )
        })}
      </div>

      {songs.length === 0 && (
        <p className="secondary empty-note">This playlist has no songs.</p>
      )}

      {/* Rename Dialog */}
      {showRenameDialog && (
        <div className="glass-dialog-backdrop" onClick={() => setShowRenameDialog(false)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Rename Playlist</h2>
            <input
              type="text"
              className="glass-dialog-input"
              value={renamedName}
              onChange={(e) => setRenamedName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRename()
                if (e.key === 'Escape') setShowRenameDialog(false)
              }}
              autoFocus
            />
            <div className="glass-dialog-buttons">
              <button className="glass-button small" onClick={() => setShowRenameDialog(false)}>
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                onClick={() => void handleRename()}
                disabled={!renamedName.trim()}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Description Dialog */}
      {showDescDialog && (
        <div className="glass-dialog-backdrop" onClick={() => setShowDescDialog(false)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Edit Description</h2>
            <textarea
              className="glass-dialog-textarea"
              placeholder="Add a description for this playlist"
              value={descriptionText}
              onChange={(e) => setDescriptionText(e.target.value)}
              rows={4}
              autoFocus
            />
            <div className="glass-dialog-buttons">
              <button className="glass-button small" onClick={() => setShowDescDialog(false)}>
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                onClick={() => void handleUpdateDescription()}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {showDeleteDialog && (
        <div className="glass-dialog-backdrop" onClick={() => setShowDeleteDialog(false)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Delete Playlist</h2>
            <p className="glass-dialog-desc">
              Are you sure you want to delete “{playlist.name}”? This action cannot be undone.
            </p>
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setShowDeleteDialog(false)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                style={{ background: 'var(--accent)' }}
                onClick={() => void handleDelete()}
                disabled={isDeleting}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
