import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react'
import {
  CornerDownRight,
  ListPlus,
  ArrowDownCircle,
  Trash2,
  Heart,
  Star,
  Disc,
  User,
  ListX,
  Plus,
  ChevronRight,
  Check,
  X,
  Play,
  Shuffle
} from 'lucide-react'
import { router } from '@/app/router'
import { ui } from '@/app/uiState'
import type { Album, Playlist, Song } from '@/core/api/models'
import { downloads, localFileURL } from '@/core/downloads/downloads'
import { db } from '@/core/library/db'
import { repo } from '@/core/library/repository'
import {
  addToPlaylist,
  createPlaylistWith,
  removeFromPlaylist,
  setRating,
  setStarred
} from '@/core/library/libraryActions'
import { player } from '@/core/playback/playerEngine'
import { useSettings } from '@/core/support/settings'
import './SongMenu.css'

export interface SongMenuOptions {
  /** Set when the song is shown in the play queue (adds Remove from Queue). */
  queueIndex?: number
  playlistId?: string
}

type MenuState =
  | { kind: 'song'; x: number; y: number; song: Song; options: SongMenuOptions }
  | { kind: 'album'; x: number; y: number; album: Album }
  | null

let setGlobalMenuState: ((state: MenuState) => void) | null = null

/** Opens the song actions menu (SongActionsMenu.swift) at the pointer: right-click rows or click •••. */
export function openSongMenu(
  event: React.MouseEvent,
  song: Song,
  options: SongMenuOptions = {}
): void {
  event.preventDefault()
  event.stopPropagation()
  setGlobalMenuState?.({
    kind: 'song',
    x: event.clientX,
    y: event.clientY,
    song,
    options
  })
}

/** Opens the album actions menu at the pointer: right-click album tiles or click •••. */
export function openAlbumMenu(event: React.MouseEvent, album: Album): void {
  event.preventDefault()
  event.stopPropagation()
  setGlobalMenuState?.({
    kind: 'album',
    x: event.clientX,
    y: event.clientY,
    album
  })
}

/** Closes any open context menu. */
export function closeMenu(): void {
  setGlobalMenuState?.(null)
}

/** Renders the open menu. Mounted once in Shell. */
export function SongMenuHost() {
  const [menu, setMenu] = useState<MenuState>(null)
  setGlobalMenuState = setMenu

  const showRatings = useSettings((s) => s.showRatings)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [activeSubmenu, setActiveSubmenu] = useState<'playlist' | 'rating' | null>(null)
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [inlineNewPlaylist, setInlineNewPlaylist] = useState(false)
  const [newPlaylistName, setNewPlaylistName] = useState('')

  // Load playlists whenever playlist submenu might be opened
  useEffect(() => {
    if (!menu) return
    let active = true
    db.all<Playlist>('SELECT * FROM playlist ORDER BY name COLLATE NOCASE')
      .then((res) => {
        if (active) setPlaylists(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [menu])

  // Reset internal states on menu change
  useEffect(() => {
    if (menu) {
      setActiveSubmenu(null)
      setInlineNewPlaylist(false)
      setNewPlaylistName('')
    }
  }, [menu])

  // Clamp position to window
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const el = menuRef.current
    const rect = el.getBoundingClientRect()
    const padding = 10
    let x = menu.x
    let y = menu.y

    if (x + rect.width > window.innerWidth - padding) {
      x = window.innerWidth - rect.width - padding
    }
    if (y + rect.height > window.innerHeight - padding) {
      y = window.innerHeight - rect.height - padding
    }
    x = Math.max(padding, x)
    y = Math.max(padding, y)

    setPos({ x, y })
  }, [menu])

  // Close listeners: Esc, scroll, outside click
  useEffect(() => {
    if (!menu) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeSubmenu) {
          setActiveSubmenu(null)
        } else {
          setMenu(null)
        }
      }
    }

    const handleScroll = () => {
      setMenu(null)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [menu, activeSubmenu])

  const handleAction = useCallback((action: () => unknown | Promise<unknown>) => {
    void action()
    setMenu(null)
  }, [])

  if (!menu) return null

  const isSong = menu.kind === 'song'
  const song = isSong ? menu.song : undefined
  const album = !isSong ? menu.album : undefined
  const options = isSong ? menu.options : undefined

  const isStarred = isSong ? !!song?.starred : !!album?.starred
  const isDownloaded = isSong ? !!localFileURL(song!.id) : false

  return (
    <>
      <div
        className="context-menu-backdrop"
        onClick={() => setMenu(null)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu(null)
        }}
      />
      <div
        ref={menuRef}
        className="context-menu glass strong"
        style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {isSong && song && (
          <>
            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(() => {
                  player.enqueue([song], true)
                })
              }
            >
              <CornerDownRight size={16} />
              <span className="menu-label">Play Next</span>
            </button>

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(() => {
                  player.enqueue([song], false)
                })
              }
            >
              <ListPlus size={16} />
              <span className="menu-label">Add to Queue</span>
            </button>

            <div className="context-menu-divider" />

            {/* Add to Playlist Submenu */}
            <div
              className={`context-menu-item${activeSubmenu === 'playlist' ? ' active' : ''}`}
              onMouseEnter={() => setActiveSubmenu('playlist')}
            >
              <Plus size={16} />
              <span className="menu-label">Add to a Playlist…</span>
              <ChevronRight size={14} className="menu-chevron" />

              {activeSubmenu === 'playlist' && (
                <div
                  className={`context-submenu glass strong ${
                    pos.x + 440 > window.innerWidth ? 'pos-left' : 'pos-right'
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {!inlineNewPlaylist ? (
                    <button
                      className="context-menu-item"
                      onClick={() => setInlineNewPlaylist(true)}
                    >
                      <Plus size={14} />
                      <span className="menu-label">New Playlist…</span>
                    </button>
                  ) : (
                    <form
                      className="inline-prompt"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (newPlaylistName.trim()) {
                          handleAction(() =>
                            createPlaylistWith(newPlaylistName.trim(), [song.id])
                          )
                        }
                      }}
                    >
                      <input
                        autoFocus
                        placeholder="Playlist Name"
                        value={newPlaylistName}
                        onChange={(e) => setNewPlaylistName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setInlineNewPlaylist(false)
                          }
                        }}
                      />
                      <button type="submit">Create</button>
                    </form>
                  )}

                  {playlists.length > 0 && <div className="context-menu-divider" />}

                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      className="context-menu-item"
                      onClick={() =>
                        handleAction(() => {
                          void addToPlaylist(pl.id, [song.id])
                        })
                      }
                    >
                      <span className="menu-label">{pl.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Download / Remove Download */}
            {isDownloaded ? (
              <button
                className="context-menu-item destructive"
                onClick={() =>
                  handleAction(() => {
                    void downloads.remove([song.id])
                  })
                }
              >
                <Trash2 size={16} />
                <span className="menu-label">Remove Download</span>
              </button>
            ) : (
              <button
                className="context-menu-item"
                onClick={() =>
                  handleAction(() => {
                    void downloads.download([song])
                  })
                }
              >
                <ArrowDownCircle size={16} />
                <span className="menu-label">Download</span>
              </button>
            )}

            {/* Love / Unlove */}
            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(() => {
                  void setStarred('song', song.id, !isStarred)
                })
              }
            >
              <Heart
                size={16}
                fill={isStarred ? 'var(--accent)' : 'none'}
                color={isStarred ? 'var(--accent)' : 'currentColor'}
              />
              <span className="menu-label">{isStarred ? 'Unlove' : 'Love'}</span>
            </button>

            {/* Rating Submenu */}
            {showRatings && (
              <div
                className={`context-menu-item${activeSubmenu === 'rating' ? ' active' : ''}`}
                onMouseEnter={() => setActiveSubmenu('rating')}
              >
                <Star size={16} />
                <span className="menu-label">Rate Song</span>
                <ChevronRight size={14} className="menu-chevron" />

                {activeSubmenu === 'rating' && (
                  <div
                    className={`context-submenu glass strong ${
                      pos.x + 440 > window.innerWidth ? 'pos-left' : 'pos-right'
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {[1, 2, 3, 4, 5].map((stars) => {
                      const active = (song.userRating ?? 0) === stars
                      return (
                        <button
                          key={stars}
                          className="context-menu-item"
                          onClick={() =>
                            handleAction(() => {
                              void setRating(song.id, stars)
                            })
                          }
                        >
                          <Star
                            size={14}
                            fill={active ? 'currentColor' : 'none'}
                            color={active ? 'var(--accent)' : 'currentColor'}
                          />
                          <span className="menu-label">
                            {stars} Star{stars === 1 ? '' : 's'}
                          </span>
                          {active && <Check size={14} style={{ marginLeft: 'auto' }} />}
                        </button>
                      )
                    })}
                    {(song.userRating ?? 0) > 0 && (
                      <>
                        <div className="context-menu-divider" />
                        <button
                          className="context-menu-item destructive"
                          onClick={() =>
                            handleAction(() => {
                              void setRating(song.id, 0)
                            })
                          }
                        >
                          <X size={14} />
                          <span className="menu-label">Clear Rating</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="context-menu-divider" />

            {/* Go to Album */}
            {song.albumId && (
              <button
                className="context-menu-item"
                onClick={() =>
                  handleAction(() => {
                    router.open('albums', { kind: 'album', id: song.albumId! })
                    ui.closePlayer()
                  })
                }
              >
                <Disc size={16} />
                <span className="menu-label">Go to Album</span>
              </button>
            )}

            {/* Go to Artist */}
            {song.artistId && (
              <button
                className="context-menu-item"
                onClick={() =>
                  handleAction(() => {
                    router.open('artists', { kind: 'artist', id: song.artistId! })
                    ui.closePlayer()
                  })
                }
              >
                <User size={16} />
                <span className="menu-label">Go to Artist</span>
              </button>
            )}

            {/* Remove from Queue */}
            {options?.queueIndex !== undefined && (
              <>
                <div className="context-menu-divider" />
                <button
                  className="context-menu-item destructive"
                  onClick={() =>
                    handleAction(() => {
                      player.removeFromQueue(options.queueIndex!)
                    })
                  }
                >
                  <ListX size={16} />
                  <span className="menu-label">Remove from Queue</span>
                </button>
              </>
            )}

            {/* Remove from Playlist */}
            {options?.playlistId && (
              <>
                <div className="context-menu-divider" />
                <button
                  className="context-menu-item destructive"
                  onClick={() =>
                    handleAction(async () => {
                      let idx = options.queueIndex
                      if (idx === undefined) {
                        const row = await db.get<{ position: number }>(
                          'SELECT position FROM playlistEntry WHERE playlistId = ? AND songId = ? LIMIT 1',
                          [options.playlistId!, song.id]
                        )
                        if (row) idx = row.position
                      }
                      if (idx !== undefined) {
                        await removeFromPlaylist(options.playlistId!, idx)
                      }
                    })
                  }
                >
                  <Trash2 size={16} />
                  <span className="menu-label">Remove from Playlist</span>
                </button>
              </>
            )}
          </>
        )}

        {!isSong && album && (
          <>
            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(async () => {
                  const songs = await repo.albumSongs(album.id)
                  player.play(songs, 0, false)
                })
              }
            >
              <Play size={16} />
              <span className="menu-label">Play</span>
            </button>

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(async () => {
                  const songs = await repo.albumSongs(album.id)
                  player.play(songs, 0, true)
                })
              }
            >
              <Shuffle size={16} />
              <span className="menu-label">Shuffle</span>
            </button>

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(async () => {
                  const songs = await repo.albumSongs(album.id)
                  player.enqueue(songs, true)
                })
              }
            >
              <CornerDownRight size={16} />
              <span className="menu-label">Play Next</span>
            </button>

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(async () => {
                  const songs = await repo.albumSongs(album.id)
                  player.enqueue(songs, false)
                })
              }
            >
              <ListPlus size={16} />
              <span className="menu-label">Add to Queue</span>
            </button>

            <div className="context-menu-divider" />

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(async () => {
                  const songs = await repo.albumSongs(album.id)
                  void downloads.download(songs)
                })
              }
            >
              <ArrowDownCircle size={16} />
              <span className="menu-label">Download</span>
            </button>

            <button
              className="context-menu-item"
              onClick={() =>
                handleAction(() => {
                  void setStarred('album', album.id, !isStarred)
                })
              }
            >
              <Heart
                size={16}
                fill={isStarred ? 'var(--accent)' : 'none'}
                color={isStarred ? 'var(--accent)' : 'currentColor'}
              />
              <span className="menu-label">{isStarred ? 'Unlove' : 'Love'}</span>
            </button>

            {album.artistId && (
              <>
                <div className="context-menu-divider" />
                <button
                  className="context-menu-item"
                  onClick={() =>
                    handleAction(() => {
                      router.open('artists', { kind: 'artist', id: album.artistId! })
                      ui.closePlayer()
                    })
                  }
                >
                  <User size={16} />
                  <span className="menu-label">Go to Artist</span>
                </button>
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}
