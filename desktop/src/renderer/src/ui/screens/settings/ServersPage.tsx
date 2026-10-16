import { useState } from 'react'
import { Check, ChevronRight, Plus, RefreshCw, Server, Trash2 } from 'lucide-react'
import { signIn, switchAccount, syncNow, useApp } from '@/app/appModel'
import { router } from '@/app/router'
import { normalizeAddress, type ServerAccount } from '@/core/api/accounts'
import { useLiveQuery } from '@/core/library/db'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../../design/Page'
import './settings.css'

interface LibraryCounts {
  artists: number
  albums: number
  songs: number
  playlists: number
}

export function ServersPage() {
  const accounts = useApp((s) => s.accounts)
  const activeAccount = useApp((s) => s.account)
  const resolvedAddress = useApp((s) => s.address)
  const isOffline = useApp((s) => s.offline)

  const [isRefreshing, setIsRefreshing] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)

  // Form states for Add Server
  const [serverName, setServerName] = useState('')
  const [serverUrl, setServerUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const counts = useLiveQuery<LibraryCounts>(
    async () => {
      const [artists, albums, songs, playlists] = await Promise.all([
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM artist'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM album'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM song'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM playlist')
      ])
      return {
        artists: artists?.c ?? 0,
        albums: albums?.c ?? 0,
        songs: songs?.c ?? 0,
        playlists: playlists?.c ?? 0
      }
    },
    ['artist', 'album', 'song', 'playlist'],
    []
  )

  const handleReSync = async () => {
    setIsRefreshing(true)
    try {
      await syncNow(true)
      toast('Library re-synced successfully', 'info')
    } catch (e) {
      toast(`Re-sync failed: ${errorMessage(e)}`, 'error')
    } finally {
      setIsRefreshing(false)
    }
  }

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault()
    setAddError(null)

    const normalized = normalizeAddress(serverUrl)
    if (!normalized) {
      setAddError('Please enter a valid URL (e.g. https://music.example.com or 192.168.1.5:4533)')
      return
    }
    if (!username.trim()) {
      setAddError('Username is required')
      return
    }

    setIsSubmitting(true)
    try {
      const newAccount: ServerAccount = {
        id: crypto.randomUUID(),
        name: serverName.trim() || 'Navidrome',
        username: username.trim(),
        addresses: [normalized],
        createdAt: new Date().toISOString()
      }
      await signIn(newAccount, password)
      setShowAddModal(false)
      setServerName('')
      setServerUrl('')
      setUsername('')
      setPassword('')
    } catch (err) {
      setAddError(`Failed to add server: ${errorMessage(err)}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeleteAccount = async (id: string, name: string) => {
    if (accounts.length <= 1) {
      toast('Cannot remove the only server account.', 'error')
      return
    }
    if (confirm(`Remove server "${name}"?`)) {
      try {
        await window.km.accounts.remove(id)
        const { accounts: updated } = await window.km.accounts.list()
        useApp.setState({ accounts: updated })
        if (activeAccount?.id === id && updated.length > 0) {
          await switchAccount(updated[0].id)
        }
      } catch (e) {
        toast(`Failed to remove server: ${errorMessage(e)}`, 'error')
      }
    }
  }

  return (
    <Page
      title="Manage Servers"
      toolbar={
        <button
          className="glass-button icon small"
          onClick={() => setShowAddModal(true)}
          title="Add Server"
          aria-label="Add Server"
        >
          <Plus size={16} />
        </button>
      }
    >
      <div className="settings-container">
        {/* Servers Section */}
        <div className="settings-section">
          <div className="settings-section-title">Servers</div>
          <div className="settings-group">
            {accounts.map((acc) => {
              const isActive = acc.id === activeAccount?.id
              return (
                <div
                  key={acc.id}
                  className="settings-row interactive"
                  onClick={() => {
                    if (!isActive) void switchAccount(acc.id)
                  }}
                >
                  <div className="settings-row-left">
                    <div className="settings-avatar" style={{ width: 36, height: 36 }}>
                      <Server size={18} />
                    </div>
                    <div>
                      <div className="settings-row-title">{acc.name}</div>
                      <div className="settings-row-subtitle">
                        {acc.username} • {new Date(acc.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  <div className="settings-row-right">
                    {isActive && <Check size={18} style={{ color: 'var(--accent)' }} />}
                    {accounts.length > 1 && !isActive && (
                      <button
                        className="downloads-job-cancel"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleDeleteAccount(acc.id, acc.name)
                        }}
                        title="Remove Server"
                        aria-label="Remove Server"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Current Server Section */}
        {activeAccount && (
          <>
            <div className="settings-section">
              <div className="settings-section-title">Current Server</div>
              <div className="settings-group">
                <div className="settings-row">
                  <span>Display Name</span>
                  <span className="settings-row-right">{activeAccount.name}</span>
                </div>
                <div className="settings-row">
                  <span>Username</span>
                  <span className="settings-row-right">{activeAccount.username}</span>
                </div>
                <div
                  className="settings-row interactive"
                  onClick={() => router.push({ kind: 'settingsPage', page: 'addresses' })}
                >
                  <span>Manage Addresses</span>
                  <div className="settings-row-right">
                    <span>{activeAccount.addresses.length}</span>
                    <ChevronRight size={16} className="settings-chevron" />
                  </div>
                </div>
                <div className="settings-row">
                  <span>Resolved Address</span>
                  <span
                    className="settings-row-right"
                    style={{ maxWidth: 260, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}
                  >
                    {resolvedAddress ?? '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Sync Status Section */}
            <div className="settings-section">
              <div className="settings-section-title">Sync Status</div>
              <div className="settings-group">
                <div className="settings-row">
                  <span>Status</span>
                  <div className="settings-row-right">
                    {isRefreshing ? (
                      <span className="settings-badge neutral">
                        <span className="settings-spinner" />
                        <span>Syncing…</span>
                      </span>
                    ) : isOffline ? (
                      <span className="settings-badge offline">Offline</span>
                    ) : (
                      <span className="settings-badge online">Synced</span>
                    )}
                  </div>
                </div>
                <div className="settings-row">
                  <span>Last Sync</span>
                  <span className="settings-row-right">
                    {activeAccount.lastSyncAt
                      ? new Date(activeAccount.lastSyncAt).toLocaleString()
                      : 'Never'}
                  </span>
                </div>
                <div
                  className="settings-row interactive"
                  onClick={() => void handleReSync()}
                >
                  <span>Re-sync with Server</span>
                  <div className="settings-row-right">
                    {isRefreshing ? (
                      <span className="settings-spinner" />
                    ) : (
                      <RefreshCw size={16} style={{ color: 'var(--accent)' }} />
                    )}
                  </div>
                </div>
              </div>
              <div className="settings-section-footer">
                If you notice data inconsistencies with your server, re-sync to refresh the local mirror.
              </div>
            </div>

            {/* Library Counts Section */}
            <div className="settings-section">
              <div className="settings-section-title">Library Mirror</div>
              <div className="settings-group">
                <div className="settings-row">
                  <span>Artists</span>
                  <span className="settings-row-right">{counts?.artists ?? 0}</span>
                </div>
                <div className="settings-row">
                  <span>Albums</span>
                  <span className="settings-row-right">{counts?.albums ?? 0}</span>
                </div>
                <div className="settings-row">
                  <span>Songs</span>
                  <span className="settings-row-right">{counts?.songs ?? 0}</span>
                </div>
                <div className="settings-row">
                  <span>Playlists</span>
                  <span className="settings-row-right">{counts?.playlists ?? 0}</span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Add Server Modal */}
      {showAddModal && (
        <div className="settings-modal-backdrop" onClick={() => setShowAddModal(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Add Server</h3>
            <form onSubmit={handleAddServer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label className="settings-section-title" style={{ padding: '0 0 4px', display: 'block' }}>
                  Server Name
                </label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="My Music Server"
                  value={serverName}
                  onChange={(e) => setServerName(e.target.value)}
                />
              </div>

              <div>
                <label className="settings-section-title" style={{ padding: '0 0 4px', display: 'block' }}>
                  Server Address / URL
                </label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="https://music.example.com"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="settings-section-title" style={{ padding: '0 0 4px', display: 'block' }}>
                  Username
                </label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="admin"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="settings-section-title" style={{ padding: '0 0 4px', display: 'block' }}>
                  Password
                </label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>

              {addError && (
                <div style={{ color: '#ff3b30', fontSize: 13, lineHeight: 1.4 }}>
                  {addError}
                </div>
              )}

              <div className="settings-modal-actions">
                <button
                  type="button"
                  className="settings-btn cancel"
                  onClick={() => setShowAddModal(false)}
                  disabled={isSubmitting}
                >
                  Cancel
                </button>
                <button type="submit" className="settings-btn primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Connecting…' : 'Add Server'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Page>
  )
}
