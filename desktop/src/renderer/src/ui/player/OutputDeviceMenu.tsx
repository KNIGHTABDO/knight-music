import { useEffect, useRef, useState } from 'react'
import { Check, Speaker } from 'lucide-react'
import { player, usePlayer } from '@/core/playback/playerEngine'

interface Props {
  onClose: () => void
}

/**
 * Popover listing audio output devices (AirPlay / audiooutput devices).
 * Refreshes automatically on devicechange.
 */
export function OutputDeviceMenu({ onClose }: Props) {
  const currentDeviceId = usePlayer((s) => s.outputDeviceId)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let mounted = true

    async function loadDevices() {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return
        const all = await navigator.mediaDevices.enumerateDevices()
        if (mounted) {
          const outputs = all.filter((d) => d.kind === 'audiooutput')
          setDevices(outputs)
        }
      } catch {
        // ignore device listing error
      }
    }

    void loadDevices()

    const onDeviceChange = () => {
      void loadDevices()
    }

    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
    return () => {
      mounted = false
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
    }
  }, [])

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('mousedown', handleOutsideClick)
    return () => window.removeEventListener('mousedown', handleOutsideClick)
  }, [onClose])

  const selectDevice = (deviceId: string) => {
    void player.setOutputDevice(deviceId)
    onClose()
  }

  // Deduplicate and fallback for default
  const deviceList = devices.length > 0
    ? devices
    : [{ deviceId: '', label: 'Default Output Device', kind: 'audiooutput' as const, groupId: '', toJSON: () => ({}) }]

  return (
    <div ref={containerRef} className="player-popover-card glass strong" role="dialog" aria-label="Audio Output Devices">
      <div className="popover-header-title">Output Device</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {deviceList.map((dev, idx) => {
          const isSelected = dev.deviceId === currentDeviceId || (!currentDeviceId && dev.deviceId === 'default') || (!currentDeviceId && dev.deviceId === '')
          const label = dev.label || `Audio Output ${idx + 1}`
          return (
            <button
              key={dev.deviceId || idx}
              type="button"
              className={`popover-list-item${isSelected ? ' selected' : ''}`}
              onClick={() => selectDevice(dev.deviceId)}
            >
              <span className="one-line" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Speaker size={15} />
                {label}
              </span>
              {isSelected && <Check size={16} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}
