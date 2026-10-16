import { Check, Heart, Music } from 'lucide-react'
import { updateSettings, useSettings } from '@/core/support/settings'
import { Page } from '../../design/Page'
import './settings.css'

interface Swatch {
  name: string
  hex: string
}

const swatches: Swatch[] = [
  { name: 'Red', hex: '#FA2D48' },
  { name: 'Pink', hex: '#FF2D55' },
  { name: 'Orange', hex: '#FF9500' },
  { name: 'Yellow', hex: '#FFCC00' },
  { name: 'Green', hex: '#34C759' },
  { name: 'Teal', hex: '#30B0C7' },
  { name: 'Blue', hex: '#007AFF' },
  { name: 'Indigo', hex: '#5856D6' },
  { name: 'Purple', hex: '#AF52DE' }
]

export function CustomizePage() {
  const s = useSettings()

  const isCurrentAccent = (hex: string) => {
    return s.accentColorHex.toLowerCase() === hex.toLowerCase()
  }

  return (
    <Page title="Customize">
      <div className="settings-container">
        {/* Accent Color */}
        <div className="settings-section">
          <div className="settings-section-title">Accent Color</div>
          <div className="settings-group">
            <div className="swatches-grid">
              {swatches.map((swatch) => {
                const selected = isCurrentAccent(swatch.hex)
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={`swatch-item${selected ? ' selected' : ''}`}
                    onClick={() => updateSettings({ accentColorHex: swatch.hex })}
                  >
                    <div
                      className={`swatch-circle${selected ? ' selected' : ''}`}
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {selected && <Check size={18} strokeWidth={3} />}
                    </div>
                    <span className="swatch-label">{swatch.name}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Glass & Visuals */}
        <div className="settings-section">
          <div className="settings-section-title">Visual Effects</div>
          <div className="settings-group">
            <div className="settings-row">
              <div>
                <div className="settings-row-title">Reduce Glass Effects</div>
                <div className="settings-row-subtitle">
                  Disable SVG refraction filters for smoother performance
                </div>
              </div>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.glassLite}
                  onChange={(e) => updateSettings({ glassLite: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Animated Artwork</div>
                <div className="settings-row-subtitle">
                  Play looping video covers for supported albums
                </div>
              </div>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.animatedArtworkEnabled}
                  onChange={(e) => updateSettings({ animatedArtworkEnabled: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>
          </div>
        </div>

        {/* Live Preview */}
        <div className="settings-section">
          <div className="settings-section-title">Theme Preview</div>
          <div className="settings-group" style={{ padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 8,
                    background: 'rgba(255,255,255,0.08)',
                    display: 'grid',
                    placeItems: 'center',
                    color: 'var(--accent)'
                  }}
                >
                  <Music size={22} />
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 16 }}>Knight Music Theme</div>
                  <div style={{ color: 'var(--label-2)', fontSize: 13 }}>Desktop Player</div>
                </div>
              </div>
              <Heart size={20} fill="var(--accent)" color="var(--accent)" />
            </div>

            <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
              <button className="glass-button prominent">Glass Prominent</button>
              <button className="glass-button">Glass Button</button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--label-2)' }}>
              <span>Active Accent Hex</span>
              <span style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--accent)' }}>
                {s.accentColorHex.toUpperCase()}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Page>
  )
}
