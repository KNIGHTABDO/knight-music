import { ArrowUpRight } from 'lucide-react'
import { Page } from '../../design/Page'
import './settings.css'

export function AboutPage() {
  const version = '0.1.0'
  const platform = window.km?.platform || 'desktop'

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
                // If icon fails to load, hide
                ;(e.target as HTMLElement).style.display = 'none'
              }}
            />
            <h2 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Knight Music Desktop</h2>
            <div style={{ color: 'var(--label-2)', fontSize: 14 }}>
              Version {version} ({platform})
            </div>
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
