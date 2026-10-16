import { useState } from 'react'
import { RefreshCw, Search } from 'lucide-react'
import { syncNow, useApp } from '@/app/appModel'
import type { ScanStatus } from '@/core/api/models'
import { useLiveQuery } from '@/core/library/db'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../../design/Page'
import './settings.css'

interface LibraryStats {
  songs: number
  albums: number
  artists: number
  playlists: number
  genres: number
}

export function LibraryPage() {
  const account = useApp((s) => s.account)
  const client = useApp((s) => s.client)
  const isOffline = useApp((s) => s.offline)

  const [isSyncing, setIsSyncing] = useState(false)
  const [isScanning, setIsScanning] = useState(false)
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null)

  const stats = useLiveQuery<LibraryStats>(
    async () => {
      const [songs, albums, artists, playlists, genres] = await Promise.all([
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM song'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM album'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM artist'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM playlist'),
        window.km?.db?.get<{ c: number }>('SELECT COUNT(*) as c FROM genre')
      ])
      return {
        songs: songs?.c ?? 0,
        albums: albums?.c ?? 0,
        artists: artists?.c ?? 0,
        playlists: playlists?.c ?? 0,
        genres: genres?.c ?? 0
      }
    },
    ['song', 'album', 'artist', 'playlist', 'genre'],
    []
  )

  const handleSync = async (force: boolean) => {
    setIsSyncing(true)
    try {
      await syncNow(force)
      toast(force ? 'Full sync completed' : 'Sync completed', 'info')
    } catch (e) {
      toast(`Sync failed: ${errorMessage(e)}`, 'error')
    } finally {
      setIsSyncing(false)
    }
  }

  const handleStartScan = async (full: boolean) => {
    if (!client) {
      toast('Not connected to a server', 'error')
      return
    }
    setIsScanning(true)
    try {
      const initial = await client.startScan(full)
      setScanStatus(initial)
      toast(full ? 'Full scan started on server' : 'Quick scan started on server', 'info')

      // Poll scan status until finished
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const status = await client.getScanStatus()
        setScanStatus(status)
        if (!status.scanning) break
      }
      // Once scan finishes, sync library
      await syncNow(false)
    } catch (e) {
      toast(`Server scan failed: ${errorMessage(e)}`, 'error')
    } finally {
      setIsScanning(false)
    }
  }

  return (
    <Page title="Library">
      <div className="settings-container">
        {/* Sync Status */}
        <div className="settings-section">
          <div className="settings-section-title">Synchronization</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Last Sync</span>
              <span className="settings-row-right">
                {account?.lastSyncAt ? new Date(account.lastSyncAt).toLocaleString() : 'Never'}
              </span>
            </div>

            <button
              className="settings-row interactive"
              disabled={isSyncing || isOffline}
              onClick={() => void handleSync(false)}
            >
              <span>Sync Now</span>
              <div className="settings-row-right">
                {isSyncing ? (
                  <span className="settings-spinner" />
                ) : (
                  <RefreshCw size={16} style={{ color: 'var(--accent)' }} />
                )}
              </div>
            </button>

            <button
              className="settings-row interactive"
              disabled={isSyncing || isOffline}
              onClick={() => void handleSync(true)}
            >
              <span>Force Full Sync</span>
              <div className="settings-row-right">
                <RefreshCw size={16} style={{ color: 'var(--accent)' }} />
              </div>
            </button>
          </div>
          <div className="settings-section-footer">
            Incremental sync fetches changes made on the server. Force Full Sync re-downloads the entire library mirror from scratch.
          </div>
        </div>

        {/* Server Library Scans */}
        <div className="settings-section">
          <div className="settings-section-title">Server File Scan</div>
          <div className="settings-group">
            {scanStatus && (
              <div className="settings-row">
                <span>Scan Status</span>
                <span className="settings-row-right">
                  {scanStatus.scanning ? 'Scanning…' : 'Idle'}
                  {scanStatus.count !== undefined && ` (${scanStatus.count} tracks)`}
                </span>
              </div>
            )}

            <button
              className="settings-row interactive"
              disabled={isScanning || isOffline || !client}
              onClick={() => void handleStartScan(false)}
            >
              <span>Force Quick Scan</span>
              <div className="settings-row-right">
                {isScanning ? (
                  <span className="settings-spinner" />
                ) : (
                  <Search size={16} style={{ color: 'var(--accent)' }} />
                )}
              </div>
            </button>

            <button
              className="settings-row interactive"
              disabled={isScanning || isOffline || !client}
              onClick={() => void handleStartScan(true)}
            >
              <span>Force Full Scan</span>
              <div className="settings-row-right">
                <Search size={16} style={{ color: 'var(--accent)' }} />
              </div>
            </button>
          </div>
          <div className="settings-section-footer">
            Orders Navidrome to scan its music folders on disk for newly added files.
          </div>
        </div>

        {/* Database Mirror Counts */}
        <div className="settings-section">
          <div className="settings-section-title">Local Mirror Database</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Songs</span>
              <span className="settings-row-right">{stats?.songs ?? 0}</span>
            </div>
            <div className="settings-row">
              <span>Albums</span>
              <span className="settings-row-right">{stats?.albums ?? 0}</span>
            </div>
            <div className="settings-row">
              <span>Artists</span>
              <span className="settings-row-right">{stats?.artists ?? 0}</span>
            </div>
            <div className="settings-row">
              <span>Playlists</span>
              <span className="settings-row-right">{stats?.playlists ?? 0}</span>
            </div>
            <div className="settings-row">
              <span>Genres</span>
              <span className="settings-row-right">{stats?.genres ?? 0}</span>
            </div>
          </div>
        </div>
      </div>
    </Page>
  )
}
