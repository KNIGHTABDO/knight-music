import { useEffect, useRef, useState } from 'react'
import { Check, Moon } from 'lucide-react'
import { sleepTimer, useSleepTimer } from '@/core/playback/sleepTimer'
import { formatTime } from '../design/format'

interface Props {
  onClose: () => void
}

const PRESETS = [5, 15, 30, 45, 60] as const

/**
 * Sleep timer selection popover (off / 5 / 15 / 30 / 45 / 60 min / end of song).
 * Displays live countdown if a timer is active.
 */
export function SleepTimerMenu({ onClose }: Props) {
  const { mode, endsAt } = useSleepTimer()
  const containerRef = useRef<HTMLDivElement>(null)
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!endsAt) return
    const interval = setInterval(() => {
      setTick((t) => t + 1)
    }, 1000)
    return () => clearInterval(interval)
  }, [endsAt])

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('mousedown', handleOutsideClick)
    return () => window.removeEventListener('mousedown', handleOutsideClick)
  }, [onClose])

  const select = (value: number | 'endOfSong' | null) => {
    sleepTimer.set(value)
    onClose()
  }

  const remainingSeconds = endsAt ? Math.max(0, Math.round((endsAt - Date.now()) / 1000)) : undefined

  return (
    <div
      ref={containerRef}
      className="player-popover-card glass strong"
      style={{ minWidth: 200 }}
      role="dialog"
      aria-label="Sleep Timer"
    >
      <div className="popover-header-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Moon size={14} />
        Sleep Timer
      </div>

      {mode && (
        <div style={{ fontSize: 13, color: 'var(--accent)', fontWeight: 500, padding: '2px 8px' }}>
          {mode === 'endOfSong'
            ? 'Stops at end of song'
            : remainingSeconds !== undefined
              ? `${formatTime(remainingSeconds)} remaining`
              : `${mode} minutes`}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {PRESETS.map((mins) => {
          const isSelected = mode === mins
          return (
            <button
              key={mins}
              type="button"
              className={`popover-list-item${isSelected ? ' selected' : ''}`}
              onClick={() => select(mins)}
            >
              <span>{mins} Minutes</span>
              {isSelected && <Check size={16} />}
            </button>
          )
        })}

        <button
          type="button"
          className={`popover-list-item${mode === 'endOfSong' ? ' selected' : ''}`}
          onClick={() => select('endOfSong')}
        >
          <span>End of Song</span>
          {mode === 'endOfSong' && <Check size={16} />}
        </button>

        {mode !== null && (
          <>
            <div style={{ height: 1, background: 'var(--hairline)', margin: '4px 0' }} />
            <button
              type="button"
              className="popover-list-item"
              style={{ color: '#ff453a' }}
              onClick={() => select(null)}
            >
              <span>Turn Off</span>
            </button>
          </>
        )}
      </div>
    </div>
  )
}
