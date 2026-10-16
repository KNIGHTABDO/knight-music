import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useApp } from '@/app/appModel'
import type { OpenSubsonicExtension, ScanStatus } from '@/core/api/models'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../../design/Page'
import './settings.css'

interface PingMeta {
  type?: string
  version?: string
  serverVersion?: string
}

export function ServerStatusPage() {
  const client = useApp((s) => s.client)
  const isOffline = useApp((s) => s.offline)
  const address = useApp((s) => s.address)

  const [isLoading, setIsLoading] = useState(false)
  const [latencyMs, setLatencyMs] = useState<number | null>(null)
  const [pingMeta, setPingMeta] = useState<PingMeta | null>(null)
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null)
  const [extensions, setExtensions] = useState<OpenSubsonicExtension[]>([])
  const [isScanning, setIsScanning] = useState(false)

  const loadStatus = async () => {
    if (!client || isOffline) return
    setIsLoading(true)
    try {
      // 1. Measure ping latency and fetch ping metadata
      const t0 = performance.now()
      const pingUrl = `${client.baseURL}/rest/ping?u=${encodeURIComponent(client.username)}&f=json`
      // Client has ping()
      await client.ping()
      const t1 = performance.now()
      setLatencyMs(Math.round(t1 - t0))

      // Try reading raw ping response for serverVersion/type
      try {
        const res = await fetch(pingUrl)
        if (res.ok) {
          const json = await res.json()
          const envelope = json['subsonic-response']
          if (envelope) {
            setPingMeta({
              type: envelope.type,
              version: envelope.version,
              serverVersion: envelope.serverVersion
            })
          }
        }
      } catch {
        // Fallback
      }

      // 2. Scan status and extensions in parallel
      const [scan, exts] = await Promise.all([
        client.getScanStatus().catch(() => null),
        client.getOpenSubsonicExtensions().catch(() => [])
      ])
      if (scan) setScanStatus(scan)
      setExtensions(exts)
    } catch (e) {
      toast(`Server check failed: ${errorMessage(e)}`, 'error')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadStatus()
  }, [client, isOffline])

  const handleStartScan = async (full: boolean) => {
    if (!client) return
    setIsScanning(true)
    try {
      const status = await client.startScan(full)
      setScanStatus(status)
      toast(full ? 'Full scan started' : 'Quick scan started', 'info')
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const curr = await client.getScanStatus()
        setScanStatus(curr)
        if (!curr.scanning) break
      }
    } catch (e) {
      toast(`Scan error: ${errorMessage(e)}`, 'error')
    } finally {
      setIsScanning(false)
    }
  }

  return (
    <Page
      title="Server Status"
      toolbar={
        <button
          className="glass-button icon small"
          onClick={() => void loadStatus()}
          disabled={isLoading}
          title="Refresh Status"
          aria-label="Refresh Status"
        >
          <RefreshCw size={15} className={isLoading ? 'spin' : ''} />
        </button>
      }
    >
      <div className="settings-container">
        {/* Status Section */}
        <div className="settings-section">
          <div className="settings-section-title">Connection</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Status</span>
              <div className="settings-row-right">
                {isOffline ? (
                  <span className="settings-badge offline">Offline</span>
                ) : (
                  <span className="settings-badge online">Online</span>
                )}
              </div>
            </div>

            <div className="settings-row">
              <span>Ping Latency</span>
              <span className="settings-row-right">
                {latencyMs !== null ? `${latencyMs} ms` : '—'}
              </span>
            </div>

            <div className="settings-row">
              <span>Connected Address</span>
              <span
                className="settings-row-right"
                style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {address ?? '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Server Info Section */}
        <div className="settings-section">
          <div className="settings-section-title">Server Software</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Server Type</span>
              <span className="settings-row-right">
                {pingMeta?.type ? pingMeta.type.charAt(0).toUpperCase() + pingMeta.type.slice(1) : 'Navidrome'}
              </span>
            </div>

            <div className="settings-row">
              <span>Server Version</span>
              <span className="settings-row-right">
                {pingMeta?.serverVersion || (pingMeta?.version ? `Subsonic v${pingMeta.version}` : '—')}
              </span>
            </div>
          </div>
        </div>

        {/* Server Scan Status */}
        <div className="settings-section">
          <div className="settings-section-title">Server Scan Status</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Scanning</span>
              <span className="settings-row-right">
                {scanStatus?.scanning ? 'In Progress…' : 'Idle'}
              </span>
            </div>

            <div className="settings-row">
              <span>Remote Song Count</span>
              <span className="settings-row-right">
                {scanStatus?.count !== undefined ? scanStatus.count : '—'}
              </span>
            </div>

            <div className="settings-row">
              <span>Remote Folders</span>
              <span className="settings-row-right">
                {scanStatus?.folderCount !== undefined ? scanStatus.folderCount : '—'}
              </span>
            </div>

            <div className="settings-row">
              <span>Last Scan</span>
              <span className="settings-row-right">
                {scanStatus?.lastScan ? new Date(scanStatus.lastScan).toLocaleString() : '—'}
              </span>
            </div>

            <button
              className="settings-row interactive"
              disabled={isScanning || isOffline || !client}
              onClick={() => void handleStartScan(false)}
            >
              <span>Force Quick Scan</span>
              <div className="settings-row-right">
                {isScanning && <span className="settings-spinner" />}
              </div>
            </button>
          </div>
        </div>

        {/* OpenSubsonic Extensions */}
        <div className="settings-section">
          <div className="settings-section-title">
            OpenSubsonic Extensions ({extensions.length})
          </div>
          <div className="settings-group">
            {extensions.length === 0 ? (
              <div className="settings-row" style={{ color: 'var(--label-2)' }}>
                {isLoading ? 'Loading extensions…' : 'No extensions reported'}
              </div>
            ) : (
              extensions.map((ext) => (
                <div key={ext.name} className="settings-row">
                  <span className="settings-row-title">{ext.name}</span>
                  <span className="settings-row-right">
                    v{ext.versions?.join(', ') || '1'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </Page>
  )
}
