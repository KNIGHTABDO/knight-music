import { ChevronRight } from 'lucide-react'
import { useSettings, updateSettings, type ReplayGainMode } from '@/core/support/settings'
import { openAutoMixPreview, AutoMixPreview } from '@/ui/automix/AutoMixPreview'
import { Page } from '../../design/Page'
import './settings.css'

const bitrateOptions = [
  { label: 'Original', value: 0 },
  { label: '320 kbps', value: 320 },
  { label: '256 kbps', value: 256 },
  { label: '192 kbps', value: 192 },
  { label: '128 kbps', value: 128 }
]

const formatOptions = [
  { label: 'Original (Server Default)', value: '' },
  { label: 'MP3', value: 'mp3' },
  { label: 'Opus', value: 'opus' },
  { label: 'AAC', value: 'aac' }
]

export function PlaybackPage() {
  const s = useSettings()

  return (
    <Page title="Playback">
      <div className="settings-container">
        {/* Streaming Quality */}
        <div className="settings-section">
          <div className="settings-section-title">Streaming Quality</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Streaming Quality</span>
              <select
                className="settings-select"
                value={s.maxBitRate}
                onChange={(e) => updateSettings({ maxBitRate: Number(e.target.value) })}
              >
                {bitrateOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="settings-row">
              <span>Streaming Format</span>
              <select
                className="settings-select"
                value={s.format}
                onChange={(e) => updateSettings({ format: e.target.value })}
              >
                {formatOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Downloads Quality */}
        <div className="settings-section">
          <div className="settings-section-title">Downloads Quality</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Download Quality</span>
              <select
                className="settings-select"
                value={s.downloadMaxBitRate}
                onChange={(e) => updateSettings({ downloadMaxBitRate: Number(e.target.value) })}
              >
                {bitrateOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="settings-row">
              <span>Download Format</span>
              <select
                className="settings-select"
                value={s.downloadFormat}
                onChange={(e) => updateSettings({ downloadFormat: e.target.value })}
              >
                {formatOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* AutoMix */}
        <div className="settings-section">
          <div className="settings-section-title">AutoMix</div>
          <div className="settings-group">
            <div className="settings-row">
              <div>
                <div className="settings-row-title">AutoMix Transitions</div>
                <div className="settings-row-subtitle">
                  Beat-matched DJ transitions between tracks
                </div>
              </div>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.autoMixEnabled}
                  onChange={(e) => updateSettings({ autoMixEnabled: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>
            {s.autoMixEnabled && (
              <button
                type="button"
                className="settings-row interactive"
                onClick={openAutoMixPreview}
              >
                <span>See How AutoMix Blends the Next Song</span>
                <ChevronRight size={16} style={{ opacity: 0.4 }} />
              </button>
            )}
          </div>
          <div className="settings-section-footer">
            Songs blend into each other like a DJ set: beats are matched and tempos eased together, using an analysis of your library made by the AutoMix service on your server. Continuous albums stay gapless.
          </div>
        </div>
        <AutoMixPreview />

        {/* Playback Options */}
        <div className="settings-section">
          <div className="settings-section-title">Playback Options</div>
          <div className="settings-group">
            <div className="settings-row">
              <span>Gapless Playback</span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.gaplessEnabled}
                  onChange={(e) => updateSettings({ gaplessEnabled: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>

            <div className="settings-row">
              <span>Scrobble to Server</span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.scrobblingEnabled}
                  onChange={(e) => updateSettings({ scrobblingEnabled: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>

            <div className="settings-row">
              <span>Sync Play Queue with Server</span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.syncPlayQueueWithServer}
                  onChange={(e) => updateSettings({ syncPlayQueueWithServer: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>

            <div className="settings-row">
              <span>Show Ratings</span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={s.showRatings}
                  onChange={(e) => updateSettings({ showRatings: e.target.checked })}
                />
                <span className="settings-slider" />
              </label>
            </div>

            <div className="settings-row">
              <span>ReplayGain</span>
              <select
                className="settings-select"
                value={s.replayGainMode}
                onChange={(e) => updateSettings({ replayGainMode: e.target.value as ReplayGainMode })}
              >
                <option value="off">Off</option>
                <option value="track">Track</option>
                <option value="album">Album</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </Page>
  )
}
