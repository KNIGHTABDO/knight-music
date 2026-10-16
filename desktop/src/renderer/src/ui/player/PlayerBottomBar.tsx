import { useState } from 'react'
import { ChevronDown, ListMusic, Moon, Quote, Settings2, Speaker } from 'lucide-react'
import { ui, useUI } from '@/app/uiState'
import { useSleepTimer } from '@/core/playback/sleepTimer'
import { trackGlassPointer } from '../design/GlassFilters'
import { OutputDeviceMenu } from './OutputDeviceMenu'
import { PlaybackSettingsModal } from './PlaybackSettingsModal'
import { SleepTimerMenu } from './SleepTimerMenu'

/**
 * Bottom row of round glass buttons (port of PlayerBottomBar.swift):
 * Output device · Playback settings · Dismiss chevron · Lyrics · Queue · Sleep timer.
 */
export function PlayerBottomBar() {
  const playerPanel = useUI((s) => s.playerPanel)
  const sleepTimerState = useSleepTimer()
  const isSleepTimerActive = sleepTimerState.mode !== null

  const [showOutputMenu, setShowOutputMenu] = useState(false)
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [showSleepTimerMenu, setShowSleepTimerMenu] = useState(false)

  const togglePanel = (target: 'lyrics' | 'queue') => {
    ui.setPlayerPanel(playerPanel === target ? 'none' : target)
  }

  return (
    <div className="player-bottom-bar-row">
      {/* 1. Output Device */}
      <div className="player-popover-anchor">
        <button
          type="button"
          className="round-glass-btn glass circle interactive"
          onPointerMove={trackGlassPointer}
          onClick={() => {
            setShowOutputMenu(!showOutputMenu)
            setShowSettingsModal(false)
            setShowSleepTimerMenu(false)
          }}
          aria-label="Audio output device"
        >
          <Speaker size={18} />
        </button>
        {showOutputMenu && <OutputDeviceMenu onClose={() => setShowOutputMenu(false)} />}
      </div>

      {/* 2. Playback Settings */}
      <div className="player-popover-anchor">
        <button
          type="button"
          className="round-glass-btn glass circle interactive"
          onPointerMove={trackGlassPointer}
          onClick={() => {
            setShowSettingsModal(!showSettingsModal)
            setShowOutputMenu(false)
            setShowSleepTimerMenu(false)
          }}
          aria-label="Playback settings"
        >
          <Settings2 size={18} />
        </button>
        {showSettingsModal && <PlaybackSettingsModal onClose={() => setShowSettingsModal(false)} />}
      </div>

      {/* 3. Dismiss chevron */}
      <button
        type="button"
        className="round-glass-btn glass circle interactive"
        onPointerMove={trackGlassPointer}
        onClick={() => ui.closePlayer()}
        aria-label="Dismiss player"
      >
        <ChevronDown size={20} />
      </button>

      {/* 4. Lyrics toggle */}
      <button
        type="button"
        className={`round-glass-btn glass circle interactive${playerPanel === 'lyrics' ? ' active' : ''}`}
        onPointerMove={trackGlassPointer}
        onClick={() => {
          setShowOutputMenu(false)
          setShowSettingsModal(false)
          setShowSleepTimerMenu(false)
          togglePanel('lyrics')
        }}
        aria-label="Toggle lyrics"
      >
        <Quote size={18} />
      </button>

      {/* 5. Queue toggle */}
      <button
        type="button"
        className={`round-glass-btn glass circle interactive${playerPanel === 'queue' ? ' active' : ''}`}
        onPointerMove={trackGlassPointer}
        onClick={() => {
          setShowOutputMenu(false)
          setShowSettingsModal(false)
          setShowSleepTimerMenu(false)
          togglePanel('queue')
        }}
        aria-label="Toggle queue"
      >
        <ListMusic size={18} />
      </button>

      {/* 6. Sleep Timer */}
      <div className="player-popover-anchor">
        <button
          type="button"
          className={`round-glass-btn glass circle interactive${isSleepTimerActive ? ' active' : ''}`}
          onPointerMove={trackGlassPointer}
          onClick={() => {
            setShowSleepTimerMenu(!showSleepTimerMenu)
            setShowOutputMenu(false)
            setShowSettingsModal(false)
          }}
          aria-label="Sleep timer"
        >
          <Moon size={18} />
          {isSleepTimerActive && <span className="sleep-timer-dot" />}
        </button>
        {showSleepTimerMenu && <SleepTimerMenu onClose={() => setShowSleepTimerMenu(false)} />}
      </div>
    </div>
  )
}
