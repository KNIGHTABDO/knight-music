import { useEffect, useRef } from 'react'
import { updateSettings, useSettings, type ReplayGainMode } from '@/core/support/settings'

interface Props {
  onClose: () => void
}

/**
 * Playback settings sheet popover (port of PlaybackSettingsSheet.swift):
 * Toggles for AutoMix and Gapless playback, ReplayGain mode, and streaming quality.
 */
export function PlaybackSettingsModal({ onClose }: Props) {
  const { gaplessEnabled, autoMixEnabled, replayGainMode, maxBitRate } = useSettings()
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('mousedown', handleOutsideClick)
    return () => window.removeEventListener('mousedown', handleOutsideClick)
  }, [onClose])

  return (
    <div
      ref={containerRef}
      className="player-popover-card glass strong"
      style={{ minWidth: 260 }}
      role="dialog"
      aria-label="Playback Settings"
    >
      <div className="popover-header-title">Playback Settings</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Gapless Playback Toggle */}
        <label className="settings-toggle-row">
          <span>Gapless Playback</span>
          <input
            type="checkbox"
            className="settings-toggle-input"
            checked={gaplessEnabled}
            onChange={(e) => updateSettings({ gaplessEnabled: e.target.checked })}
          />
        </label>

        {/* AutoMix Toggle */}
        <label className="settings-toggle-row">
          <span>AutoMix</span>
          <input
            type="checkbox"
            className="settings-toggle-input"
            checked={autoMixEnabled}
            onChange={(e) => updateSettings({ autoMixEnabled: e.target.checked })}
          />
        </label>

        {/* ReplayGain Mode */}
        <div className="settings-toggle-row">
          <span>ReplayGain</span>
          <select
            className="settings-select-input"
            value={replayGainMode}
            onChange={(e) => updateSettings({ replayGainMode: e.target.value as ReplayGainMode })}
          >
            <option value="off">Off</option>
            <option value="track">Track</option>
            <option value="album">Album</option>
          </select>
        </div>

        {/* Streaming Quality */}
        <div className="settings-toggle-row">
          <span>Quality</span>
          <select
            className="settings-select-input"
            value={maxBitRate}
            onChange={(e) => updateSettings({ maxBitRate: Number(e.target.value) })}
          >
            <option value={0}>Original (No Limit)</option>
            <option value={320}>320 kbps</option>
            <option value={256}>256 kbps</option>
            <option value={192}>192 kbps</option>
            <option value={128}>128 kbps</option>
          </select>
        </div>
      </div>
    </div>
  )
}
