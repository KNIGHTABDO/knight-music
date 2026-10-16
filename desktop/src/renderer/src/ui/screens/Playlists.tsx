import { Plus, Play, Shuffle, Pencil, Trash } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/app/appModel'
import type { Playlist } from '@/core/api/models'
import { collectionQueries } from '@/core/library/collectionQueries'
import { useLiveQuery } from '@/core/library/db'
import {
  createPlaylistAction,
  deletePlaylistAction,
  renamePlaylistAction
} from '@/core/library/playlistActions'
import { player } from '@/core/playback/playerEngine'
import { log } from '@/core/support/log'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../design/Page'
import { PlaylistTile } from '../design/PlaylistTile'
import '@/styles/collections.css'

interface MenuState {
  x: number
  y: number
  playlist: Playlist
}

export function Playlists() {
  const client = useApp((s) => s.client)
  const playlists = useLiveQuery(() => collectionQueries.playlists(), ['playlist'])

  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  const [playlistToRename, setPlaylistToRename] = useState<Playlist | null>(null)
  const [renamedName, setRenamedName] = useState('')

  const [playlistToDelete, setPlaylistToDelete] = useState<Playlist | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const [contextMenu, setContextMenu] = useState<MenuState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null)
      }
    }
    if (contextMenu) {
      document.addEventListener('pointerdown', handleOutsideClick)
    }
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
    }
  }, [contextMenu])

  const handleCreate = async () => {
    if (!client) {
      toast('Server not connected', 'error')
      return
    }
    const name = newPlaylistName.trim()
    if (!name) return

    setIsCreating(true)
    try {
      await createPlaylistAction(client, name)
      toast('Playlist Created')
      setShowCreateDialog(false)
      setNewPlaylistName('')
    } catch (e) {
      log.error(`Create playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not create playlist: ${errorMessage(e)}`, 'error')
    } finally {
      setIsCreating(false)
    }
  }

  const handleRename = async () => {
    if (!client || !playlistToRename) return
    const name = renamedName.trim()
    if (!name) return

    try {
      await renamePlaylistAction(client, playlistToRename.id, name)
      toast('Playlist Renamed')
      setPlaylistToRename(null)
      setRenamedName('')
    } catch (e) {
      log.error(`Rename playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not rename playlist: ${errorMessage(e)}`, 'error')
    }
  }

  const handleDelete = async () => {
    if (!client || !playlistToDelete) return
    setIsDeleting(true)
    try {
      await deletePlaylistAction(client, playlistToDelete.id)
      toast('Playlist Deleted')
      setPlaylistToDelete(null)
    } catch (e) {
      log.error(`Delete playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not delete playlist: ${errorMessage(e)}`, 'error')
    } finally {
      setIsDeleting(false)
    }
  }

  const handlePlay = async (p: Playlist, shuffle = false) => {
    try {
      const songs = await collectionQueries.playlistSongs(p.id)
      if (songs.length === 0) {
        toast('Playlist is empty', 'info')
        return
      }
      player.play(songs, 0, shuffle)
    } catch (e) {
      log.error(`Play playlist failed: ${errorMessage(e)}`, 'playlists')
      toast(`Could not play playlist: ${errorMessage(e)}`, 'error')
    }
  }

  return (
    <Page
      title="Playlists"
      toolbar={
        <button
          className="glass-button tinted small"
          onClick={() => {
            setNewPlaylistName('')
            setShowCreateDialog(true)
          }}
          aria-label="New Playlist"
        >
          <Plus size={16} /> New Playlist
        </button>
      }
    >
      {playlists && playlists.length === 0 && <p className="secondary empty-note">No playlists yet.</p>}

      {playlists && playlists.length > 0 && (
        <div className="playlists-grid">
          {playlists.map((playlist) => (
            <PlaylistTile
              key={playlist.id}
              playlist={playlist}
              onContextMenu={(e, p) => {
                setContextMenu({
                  x: Math.min(e.clientX, window.innerWidth - 200),
                  y: Math.min(e.clientY, window.innerHeight - 200),
                  playlist: p
                })
              }}
            />
          ))}
        </div>
      )}

      {/* Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          className="context-menu-popover glass strong"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            className="context-menu-item"
            onClick={() => {
              const p = contextMenu.playlist
              setContextMenu(null)
              void handlePlay(p, false)
            }}
          >
            <Play size={14} fill="currentColor" /> Play
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              const p = contextMenu.playlist
              setContextMenu(null)
              void handlePlay(p, true)
            }}
          >
            <Shuffle size={14} /> Shuffle
          </button>
          <div className="context-menu-divider" />
          <button
            className="context-menu-item"
            onClick={() => {
              const p = contextMenu.playlist
              setContextMenu(null)
              setPlaylistToRename(p)
              setRenamedName(p.name)
            }}
          >
            <Pencil size={14} /> Rename
          </button>
          <button
            className="context-menu-item destructive"
            onClick={() => {
              const p = contextMenu.playlist
              setContextMenu(null)
              setPlaylistToDelete(p)
            }}
          >
            <Trash size={14} /> Delete
          </button>
        </div>
      )}

      {/* Create Playlist Dialog */}
      {showCreateDialog && (
        <div className="glass-dialog-backdrop" onClick={() => setShowCreateDialog(false)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">New Playlist</h2>
            <input
              type="text"
              className="glass-dialog-input"
              placeholder="Playlist Name"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate()
                if (e.key === 'Escape') setShowCreateDialog(false)
              }}
              autoFocus
            />
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setShowCreateDialog(false)}
                disabled={isCreating}
              >
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                onClick={() => void handleCreate()}
                disabled={!newPlaylistName.trim() || isCreating}
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Dialog */}
      {playlistToRename && (
        <div className="glass-dialog-backdrop" onClick={() => setPlaylistToRename(null)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Rename Playlist</h2>
            <input
              type="text"
              className="glass-dialog-input"
              value={renamedName}
              onChange={(e) => setRenamedName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRename()
                if (e.key === 'Escape') setPlaylistToRename(null)
              }}
              autoFocus
            />
            <div className="glass-dialog-buttons">
              <button className="glass-button small" onClick={() => setPlaylistToRename(null)}>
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

      {/* Delete Confirmation Dialog */}
      {playlistToDelete && (
        <div className="glass-dialog-backdrop" onClick={() => setPlaylistToDelete(null)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Delete Playlist</h2>
            <p className="glass-dialog-desc">
              Are you sure you want to delete “{playlistToDelete.name}”? This action cannot be undone.
            </p>
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setPlaylistToDelete(null)}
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
