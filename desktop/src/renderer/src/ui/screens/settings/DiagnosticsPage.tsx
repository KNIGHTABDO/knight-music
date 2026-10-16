import { useState } from 'react'
import { Check, Copy, Trash2 } from 'lucide-react'
import { useApp } from '@/app/appModel'
import { toast } from '@/core/support/toasts'
import { Page } from '../../design/Page'
import './settings.css'

export function DiagnosticsPage() {
  const account = useApp((s) => s.account)
  const address = useApp((s) => s.address)
  const offline = useApp((s) => s.offline)

  const [copied, setCopied] = useState(false)
  const [logs, setLogs] = useState<string[]>([
    `[INFO] [app] Knight Music Desktop v0.1.0 started on ${window.km?.platform || 'linux'}`,
    `[INFO] [accounts] Active server: ${account?.name ?? 'None'} (${account?.username ?? '—'})`,
    `[INFO] [api] Active address: ${address ?? 'None'}`,
    `[INFO] [network] Connection state: ${offline ? 'Offline' : 'Online'}`
  ])

  const exportText = () => {
    return [
      `Knight Music Desktop Diagnostics`,
      `Version: 0.1.0`,
      `Platform: ${window.km?.platform || 'desktop'}`,
      `Server: ${account?.name ?? 'None'}`,
      `Address: ${address ?? 'None'}`,
      `Offline: ${offline}`,
      `--- Logs ---`,
      ...logs
    ].join('\n')
  }

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(exportText())
      setCopied(true)
      toast('Diagnostics copied to clipboard', 'info')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Failed to copy to clipboard', 'error')
    }
  }

  const handleClearLogs = () => {
    setLogs([])
    toast('Logs cleared', 'info')
  }

  return (
    <Page title="Diagnostics">
      <div className="settings-container">
        {/* Device & App Info */}
        <div className="settings-section">
          <div className="settings-section-title">Device & App Info</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>App Version</span>
              <span className="settings-row-right">0.1.0 (Desktop)</span>
            </div>

            <div className="settings-row">
              <span>Platform / OS</span>
              <span className="settings-row-right">{window.km?.platform || 'linux'}</span>
            </div>

            <div className="settings-row">
              <span>Active Server</span>
              <span className="settings-row-right">{account?.name ?? 'None'}</span>
            </div>

            <div className="settings-row">
              <span>Active Address</span>
              <span
                className="settings-row-right"
                style={{ maxWidth: 260, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}
              >
                {address ?? 'None'}
              </span>
            </div>

            <div className="settings-row">
              <span>Offline State</span>
              <div className="settings-row-right">
                {offline ? (
                  <span className="settings-badge offline">Offline</span>
                ) : (
                  <span className="settings-badge online">Online</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Log Actions */}
        <div className="settings-section">
          <div className="settings-group">
            <button className="settings-row interactive" onClick={() => void handleCopyLogs()}>
              <span>{copied ? 'Copied to Clipboard!' : 'Copy Diagnostics & Logs'}</span>
              <div className="settings-row-right">
                {copied ? <Check size={16} style={{ color: '#34c759' }} /> : <Copy size={16} />}
              </div>
            </button>

            <button className="settings-row destructive" onClick={handleClearLogs}>
              <span>Clear Diagnostics Logs</span>
              <div className="settings-row-right">
                <Trash2 size={16} />
              </div>
            </button>
          </div>
        </div>

        {/* Recent Logs Console */}
        <div className="settings-section">
          <div className="settings-section-title">Recent Logs ({logs.length})</div>
          <div
            className="settings-group"
            style={{
              padding: 14,
              fontFamily: 'monospace',
              fontSize: 12,
              lineHeight: 1.6,
              maxHeight: 240,
              overflowY: 'auto'
            }}
          >
            {logs.length === 0 ? (
              <div style={{ color: 'var(--label-3)' }}>No logs recorded.</div>
            ) : (
              logs.map((line, idx) => {
                const isErr = line.includes('[ERROR]')
                return (
                  <div key={idx} style={{ color: isErr ? '#ff3b30' : 'var(--label-2)' }}>
                    {line}
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>
    </Page>
  )
}
