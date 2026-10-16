import { useEffect, useState } from 'react'
import { ArrowDownCircle, ArrowUpRight } from 'lucide-react'
import { updateChecker, useUpdateChecker } from '@/core/support/updateChecker'
import { Page } from '../../design/Page'
import './settings.css'

export function AboutPage() {
  const [version, setVersion] = useState('0.1.0')
  const platform = window.km?.platform || 'desktop'

  const status = useUpdateChecker((s) => s.status)
  const release = useUpdateChecker((s) => s.release)
  const error = useUpdateChecker((s) => s.error)

  useEffect(() => {
    void window.km?.appVersion?.().then((v) => {
      if (v) setVersion(v)
    })
  }, [])

  return (
    <Page title="About">
      <div className="settings-container">
        {/* App Title Hero */}
        <div className="settings-section">
          <div
            className="settings-group"
            style={{ padding: '28px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}
          >
            <img
              src="./icon.png"
              alt="Knight Music"
              style={{ width: 64, height: 64, borderRadius: 14, marginBottom: 4 }}
              onError={(e) => {
                ;(e.target as HTMLElement).style.display = 'none'
              }}
            />
            <h2 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Knight Music Desktop</h2>
            <div style={{ color: 'var(--label-2)', fontSize: 14 }}>
              Version {version} ({platform})
            </div>
          </div>
        </div>

        {/* Updates Section */}
        <div className="settings-section">
          <div className="settings-section-title">Updates</div>
          <div className="settings-group">
            {status === 'available' && release && (
              <>
                <button
                  type="button"
                  className="settings-row interactive"
                  onClick={() => window.open(release.assetURL, '_blank')}
                  style={{ textDecoration: 'none' }}
                >
                  <div className="settings-row-left">
                    <ArrowDownCircle size={18} style={{ color: 'var(--accent)' }} />
                    <span style={{ color: 'var(--accent)', fontWeight: 500 }}>
                      Download {release.assetName}
                    </span>
                  </div>
                  <div className="settings-row-right">
                    <ArrowUpRight size={16} />
                  </div>
                </button>
                {release.notes && (
                  <div
                    style={{
                      padding: '10px 16px',
                      fontSize: 13,
                      color: 'var(--label-2)',
                      lineHeight: 1.4,
                      whiteSpace: 'pre-wrap',
                      borderBottom: '0.5px solid rgba(255, 255, 255, 0.08)'
                    }}
                  >
                    {release.notes.slice(0, 300).trim()}
                    {release.notes.length > 300 ? '…' : ''}
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              className="settings-row interactive"
              onClick={() => void updateChecker.check(true)}
              disabled={status === 'checking'}
            >
              <span style={{ color: 'var(--accent)', fontWeight: 500 }}>Check for Updates</span>
              <div className="settings-row-right">
                {status === 'checking' && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="settings-spinner" /> Checking…
                  </span>
                )}
                {status === 'upToDate' && <span>You're up to date</span>}
                {status === 'available' && release && (
                  <span style={{ color: 'var(--accent)' }}>Version {release.version} available</span>
                )}
                {status === 'error' && (
                  <span
                    style={{
                      color: 'var(--accent)',
                      maxWidth: 220,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                    title={error}
                  >
                    {error || 'Check failed'}
                  </span>
                )}
              </div>
            </button>
          </div>
          <div className="settings-section-footer">
            Knight Music checks GitHub releases for desktop updates (.AppImage, .deb).
          </div>
        </div>

        {/* Project Links */}
        <div className="settings-section">
          <div className="settings-section-title">Project</div>
          <div className="settings-group">
            <a
              href="https://github.com/KNIGHTABDO/knight-music"
              target="_blank"
              rel="noreferrer"
              className="settings-row interactive"
              style={{ textDecoration: 'none' }}
            >
              <span style={{ color: 'var(--accent)' }}>GitHub Repository</span>
              <div className="settings-row-right">
                <ArrowUpRight size={16} />
              </div>
            </a>
          </div>
        </div>

        {/* Acknowledgements */}
        <div className="settings-section">
          <div className="settings-section-title">Acknowledgements</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Navidrome</span>
              <span className="settings-row-right">OpenSubsonic Server</span>
            </div>
            <div className="settings-row">
              <span>Electron & Chromium</span>
              <span className="settings-row-right">Runtime</span>
            </div>
            <div className="settings-row">
              <span>React & TypeScript</span>
              <span className="settings-row-right">UI Framework</span>
            </div>
            <div className="settings-row">
              <span>SQLite & FTS5</span>
              <span className="settings-row-right">Local Library Mirror</span>
            </div>
            <div className="settings-row">
              <span>Lucide</span>
              <span className="settings-row-right">Iconography</span>
            </div>
            <div className="settings-row">
              <span>Animated Artwork</span>
              <span className="settings-row-right">artwork.m8tec.top</span>
            </div>
          </div>
        </div>
      </div>
    </Page>
  )
}
