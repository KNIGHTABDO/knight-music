import { Radio as RadioIcon, Plus, Pencil, Trash } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/app/appModel'
import type { RadioStation } from '@/core/api/models'
import { collectionQueries } from '@/core/library/collectionQueries'
import { db, useLiveQuery } from '@/core/library/db'
import { player, usePlayer } from '@/core/playback/playerEngine'
import { log } from '@/core/support/log'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../design/Page'
import '@/styles/collections.css'

function getHost(url?: string | null): string {
  if (!url) return ''
  try {
    const parsed = new URL(url.trim())
    return parsed.hostname
  } catch {
    return url.trim()
  }
}

export function RadioStations() {
  const client = useApp((s) => s.client)
  const stations = useLiveQuery(() => collectionQueries.radioStations(), ['radioStation'])

  const currentRadio = usePlayer((s) => s.radio)
  const isPlaying = usePlayer((s) => s.isPlaying)

  // Fetch stations on mount and upsert to DB
  useEffect(() => {
    if (!client) return
    client
      .getInternetRadioStations()
      .then((items) => {
        if (items && items.length > 0) {
          void db.upsert('radioStation', items, ['id'], true)
        }
      })
      .catch((e) => {
        log.error(`Failed to fetch radio stations: ${errorMessage(e)}`, 'radio')
      })
  }, [client])

  // Dialog states
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [addName, setAddName] = useState('')
  const [addStreamUrl, setAddStreamUrl] = useState('')
  const [addHomePageUrl, setAddHomePageUrl] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [stationToEdit, setStationToEdit] = useState<RadioStation | null>(null)
  const [editName, setEditName] = useState('')
  const [editStreamUrl, setEditStreamUrl] = useState('')
  const [editHomePageUrl, setEditHomePageUrl] = useState('')

  const [stationToDelete, setStationToDelete] = useState<RadioStation | null>(null)

  // Context menu
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; station: RadioStation } | null>(null)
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

  const handleAddStation = async () => {
    if (!client) return
    const name = addName.trim()
    const streamUrl = addStreamUrl.trim()
    const homePageUrl = addHomePageUrl.trim()

    if (!name || !streamUrl) {
      toast('Name and stream URL are required', 'error')
      return
    }

    setIsSubmitting(true)
    try {
      await client.createInternetRadioStation({ streamUrl, name, homepageUrl: homePageUrl || undefined })

      // Refresh list
      const remote = await client.getInternetRadioStations()
      await db.upsert('radioStation', remote, ['id'], true)

      toast('Station Added')
      setShowAddDialog(false)
      setAddName('')
      setAddStreamUrl('')
      setAddHomePageUrl('')
    } catch (e) {
      log.error(`Add radio station failed: ${errorMessage(e)}`, 'radio')
      toast(`Could not add radio station: ${errorMessage(e)}`, 'error')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleEditStation = async () => {
    if (!client || !stationToEdit) return
    const name = editName.trim()
    const streamUrl = editStreamUrl.trim()
    const homePageUrl = editHomePageUrl.trim()

    if (!name || !streamUrl) {
      toast('Name and stream URL are required', 'error')
      return
    }

    setIsSubmitting(true)
    try {
      await client.updateInternetRadioStation({ id: stationToEdit.id, streamUrl, name, homepageUrl: homePageUrl || undefined })

      // Refresh list
      const remote = await client.getInternetRadioStations()
      await db.upsert('radioStation', remote, ['id'], true)

      toast('Station Updated')
      setStationToEdit(null)
    } catch (e) {
      log.error(`Update radio station failed: ${errorMessage(e)}`, 'radio')
      toast(`Could not update radio station: ${errorMessage(e)}`, 'error')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeleteStation = async () => {
    if (!client || !stationToDelete) return
    setIsSubmitting(true)
    try {
      await client.deleteInternetRadioStation(stationToDelete.id)

      await db.write(
        [{ sql: 'DELETE FROM radioStation WHERE id = ?', params: [stationToDelete.id] }],
        ['radioStation']
      )

      toast('Station Deleted')
      setStationToDelete(null)
    } catch (e) {
      log.error(`Delete radio station failed: ${errorMessage(e)}`, 'radio')
      toast(`Could not delete radio station: ${errorMessage(e)}`, 'error')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Page
      title="Radio"
      toolbar={
        <button
          className="glass-button tinted small"
          onClick={() => {
            setAddName('')
            setAddStreamUrl('')
            setAddHomePageUrl('')
            setShowAddDialog(true)
          }}
          aria-label="Add Radio Station"
        >
          <Plus size={16} /> Add Station
        </button>
      }
    >
      {stations && stations.length === 0 && (
        <p className="secondary empty-note">No radio stations added yet.</p>
      )}

      {stations && stations.length > 0 && (
        <div className="radio-list">
          {stations.map((station) => {
            const isPlayingThis = currentRadio?.id === station.id && isPlaying
            const host = getHost(station.homePageUrl)

            return (
              <button
                key={station.id}
                className={`radio-row${isPlayingThis ? ' active' : ''}`}
                onClick={() => player.playRadio(station)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setContextMenu({
                    x: Math.min(e.clientX, window.innerWidth - 200),
                    y: Math.min(e.clientY, window.innerHeight - 200),
                    station
                  })
                }}
              >
                <div className="radio-icon-box">
                  {isPlayingThis ? (
                    <span className="eq playing" aria-label="Now playing">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    <RadioIcon size={22} />
                  )}
                </div>

                <div className="radio-row-text">
                  <div className="radio-name one-line">{station.name}</div>
                  {host && <div className="radio-sub one-line secondary">{host}</div>}
                </div>

                <div className="radio-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="glass-button icon small"
                    title="Edit station"
                    onClick={() => {
                      setStationToEdit(station)
                      setEditName(station.name)
                      setEditStreamUrl(station.streamUrl)
                      setEditHomePageUrl(station.homePageUrl || '')
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="glass-button icon small"
                    title="Delete station"
                    onClick={() => setStationToDelete(station)}
                  >
                    <Trash size={14} />
                  </button>
                </div>
              </button>
            )
          })}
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
              const st = contextMenu.station
              setContextMenu(null)
              player.playRadio(st)
            }}
          >
            <RadioIcon size={14} /> Play Station
          </button>
          <div className="context-menu-divider" />
          <button
            className="context-menu-item"
            onClick={() => {
              const st = contextMenu.station
              setContextMenu(null)
              setStationToEdit(st)
              setEditName(st.name)
              setEditStreamUrl(st.streamUrl)
              setEditHomePageUrl(st.homePageUrl || '')
            }}
          >
            <Pencil size={14} /> Edit
          </button>
          <button
            className="context-menu-item destructive"
            onClick={() => {
              const st = contextMenu.station
              setContextMenu(null)
              setStationToDelete(st)
            }}
          >
            <Trash size={14} /> Delete
          </button>
        </div>
      )}

      {/* Add Station Dialog */}
      {showAddDialog && (
        <div className="glass-dialog-backdrop" onClick={() => setShowAddDialog(false)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Add Radio Station</h2>
            <input
              type="text"
              className="glass-dialog-input"
              placeholder="Station Name"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              autoFocus
            />
            <input
              type="url"
              className="glass-dialog-input"
              placeholder="Stream URL (http://...)"
              value={addStreamUrl}
              onChange={(e) => setAddStreamUrl(e.target.value)}
            />
            <input
              type="url"
              className="glass-dialog-input"
              placeholder="Home Page URL (optional)"
              value={addHomePageUrl}
              onChange={(e) => setAddHomePageUrl(e.target.value)}
            />
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setShowAddDialog(false)}
                disabled={isSubmitting}
              >
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                onClick={() => void handleAddStation()}
                disabled={!addName.trim() || !addStreamUrl.trim() || isSubmitting}
              >
                Add Station
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Station Dialog */}
      {stationToEdit && (
        <div className="glass-dialog-backdrop" onClick={() => setStationToEdit(null)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Edit Radio Station</h2>
            <input
              type="text"
              className="glass-dialog-input"
              placeholder="Station Name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              autoFocus
            />
            <input
              type="url"
              className="glass-dialog-input"
              placeholder="Stream URL (http://...)"
              value={editStreamUrl}
              onChange={(e) => setEditStreamUrl(e.target.value)}
            />
            <input
              type="url"
              className="glass-dialog-input"
              placeholder="Home Page URL (optional)"
              value={editHomePageUrl}
              onChange={(e) => setEditHomePageUrl(e.target.value)}
            />
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setStationToEdit(null)}
                disabled={isSubmitting}
              >
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                onClick={() => void handleEditStation()}
                disabled={!editName.trim() || !editStreamUrl.trim() || isSubmitting}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {stationToDelete && (
        <div className="glass-dialog-backdrop" onClick={() => setStationToDelete(null)}>
          <div className="glass-dialog glass strong" onClick={(e) => e.stopPropagation()}>
            <h2 className="glass-dialog-title">Delete Station</h2>
            <p className="glass-dialog-desc">
              Are you sure you want to delete “{stationToDelete.name}”?
            </p>
            <div className="glass-dialog-buttons">
              <button
                className="glass-button small"
                onClick={() => setStationToDelete(null)}
                disabled={isSubmitting}
              >
                Cancel
              </button>
              <button
                className="glass-button small prominent"
                style={{ background: 'var(--accent)' }}
                onClick={() => void handleDeleteStation()}
                disabled={isSubmitting}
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
