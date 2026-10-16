import { useState } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  HardDrive,
  Info,
  Library,
  Palette,
  Sliders,
  Sparkles,
  Terminal,
  User,
  Wifi
} from 'lucide-react'
import { signOut, useApp } from '@/app/appModel'
import { router } from '@/app/router'
import { updateSettings, useSettings } from '@/core/support/settings'
import { Page } from '../../design/Page'
import { AboutPage } from './AboutPage'
import { AddressesPage } from './AddressesPage'
import { CustomizePage } from './CustomizePage'
import { DiagnosticsPage } from './DiagnosticsPage'
import { KnightSettingsPage } from '../../knight/KnightSettingsPage'
import { LibraryPage } from './LibraryPage'
import { PlaybackPage } from './PlaybackPage'
import { ServersPage } from './ServersPage'
import { ServerStatusPage } from './ServerStatusPage'
import { StoragePage } from './StoragePage'
import './settings.css'

export function Settings() {
  const account = useApp((s) => s.account)
  const isOffline = useApp((s) => s.offline)
  const client = useApp((s) => s.client)
  const s = useSettings()

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false)

  const statusText = isOffline ? 'Offline' : 'Online'
  const statusColor = isOffline ? '#ff3b30' : '#34c759'

  return (
    <Page title="Settings">
      <div className="settings-container">
        {/* Account Card */}
        <div className="settings-section">
          <div className="settings-group">
            <div
              className="settings-row interactive settings-account-card"
              onClick={() => router.push({ kind: 'settingsPage', page: 'servers' })}
            >
              <div className="settings-row-left">
                <div className="settings-avatar">
                  <User size={26} />
                </div>
                <div>
                  <div className="settings-account-name">{account?.name ?? 'Knight Music'}</div>
                  <div className="settings-row-subtitle">Manage servers, addresses, sync…</div>
                </div>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>
          </div>
        </div>

        {/* Server Status Row */}
        <div className="settings-section">
          <div className="settings-group">
            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'serverStatus' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#30b0c7' }}>
                  <Wifi size={18} />
                </div>
                <span className="settings-row-title">Status</span>
              </div>
              <div className="settings-row-right">
                <span style={{ color: statusColor, fontWeight: 600 }}>{statusText}</span>
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>
          </div>
          <div className="settings-section-footer">
            {client?.baseURL ? `Connected to ${client.baseURL}` : 'Navidrome Subsonic API'}
          </div>
        </div>

        {/* Offline Mode */}
        <div className="settings-section">
          <div className="settings-section-title">Offline Mode</div>
          <div className="settings-group">
            <div className="settings-row">
              <div className="settings-row-left">
                <span className="settings-row-title">Manual Offline Mode</span>
              </div>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.manualOfflineEnabled}
                  onChange={(e) => updateSettings({ manualOfflineEnabled: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>
          </div>
          <div className="settings-section-footer">
            When enabled, Knight Music only streams and plays locally downloaded music and cached tracks.
          </div>
        </div>

        {/* Main Settings Navigation */}
        <div className="settings-section">
          <div className="settings-group">
            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'knight' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#af52de' }}>
                  <Sparkles size={18} />
                </div>
                <span className="settings-row-title">Knight AI</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>
            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'playback' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#007aff' }}>
                  <Sliders size={18} />
                </div>
                <span className="settings-row-title">Playback</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>

            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'storage' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#5856d6' }}>
                  <HardDrive size={18} />
                </div>
                <span className="settings-row-title">Storage</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>

            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'customize' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: 'var(--accent)' }}>
                  <Palette size={18} />
                </div>
                <span className="settings-row-title">Customize</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>

            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'library' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#34c759' }}>
                  <Library size={18} />
                </div>
                <span className="settings-row-title">Library</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>
          </div>
        </div>

        {/* Log Out */}
        <div className="settings-section">
          <div className="settings-group">
            <button
              className="settings-row destructive"
              onClick={() => setShowLogoutConfirm(true)}
            >
              Log Out
            </button>
          </div>
        </div>

        {/* App Version & Diagnostics */}
        <div className="settings-section">
          <div className="settings-group">
            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'about' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#8e8e93' }}>
                  <Info size={18} />
                </div>
                <span className="settings-row-title">About</span>
              </div>
              <div className="settings-row-right">
                <span>0.1.0</span>
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>

            <div
              className="settings-row interactive"
              onClick={() => router.push({ kind: 'settingsPage', page: 'diagnostics' })}
            >
              <div className="settings-row-left">
                <div className="settings-row-icon" style={{ background: '#ff9500' }}>
                  <Terminal size={18} />
                </div>
                <span className="settings-row-title">Diagnostics</span>
              </div>
              <div className="settings-row-right">
                <ChevronRight size={18} className="settings-chevron" />
              </div>
            </div>
          </div>
        </div>

        {/* GitHub External Link */}
        <div className="settings-section">
          <div className="settings-group">
            <a
              href="https://github.com/KNIGHTABDO/knight-music"
              target="_blank"
              rel="noreferrer"
              className="settings-row interactive"
              style={{ textDecoration: 'none' }}
            >
              <div className="settings-row-left">
                <span className="settings-row-title" style={{ color: 'var(--accent)' }}>
                  GitHub
                </span>
              </div>
              <div className="settings-row-right">
                <ArrowUpRight size={16} />
              </div>
            </a>
          </div>
        </div>
      </div>

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div className="settings-modal-backdrop" onClick={() => setShowLogoutConfirm(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Log Out?</h3>
            <p className="settings-modal-desc">
              Are you sure you want to log out? Cached and downloaded songs for this server will be deleted.
            </p>
            <div className="settings-modal-actions">
              <button
                className="settings-btn cancel"
                onClick={() => setShowLogoutConfirm(false)}
              >
                Cancel
              </button>
              <button
                className="settings-btn destructive"
                onClick={() => {
                  setShowLogoutConfirm(false)
                  void signOut()
                }}
              >
                Log Out
              </button>
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}

export function SettingsPage({ page }: { page: string }) {
  switch (page) {
    case 'servers':
      return <ServersPage />
    case 'addresses':
      return <AddressesPage />
    case 'playback':
      return <PlaybackPage />
    case 'storage':
      return <StoragePage />
    case 'customize':
      return <CustomizePage />
    case 'library':
      return <LibraryPage />
    case 'serverStatus':
      return <ServerStatusPage />
    case 'about':
      return <AboutPage />
    case 'diagnostics':
      return <DiagnosticsPage />
    case 'knight':
      return <KnightSettingsPage />
    default:
      return <Settings />
  }
}
