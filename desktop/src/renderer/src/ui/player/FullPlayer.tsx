import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Music } from 'lucide-react'
import { ui, useUI } from '@/app/uiState'
import { useCurrentSong, usePlayer } from '@/core/playback/playerEngine'
import { trackGlassPointer } from '../design/GlassFilters'
import { LyricsPanel } from './LyricsPanel'
import { PlayerArtwork } from './PlayerArtwork'
import { PlayerBackground } from './PlayerBackground'
import { PlayerBottomBar } from './PlayerBottomBar'
import { PlayerHeader } from './PlayerHeader'
import { PlayerScrubber } from './PlayerScrubber'
import { PlayerTransport } from './PlayerTransport'
import { PlayerVolume } from './PlayerVolume'
import { QueuePanel } from './QueuePanel'
import './player.css'

/**
 * Full-window player overlay (port of FullPlayerView.swift).
 * Responsive side-by-side (>= 1000px) or stacked (< 1000px) layout.
 * Draggable title-bar strip (.drag, controls .no-drag) with 150px window control clearance.
 * Opens and closes with smooth zoom/scale + fade spring animation.
 */
export function FullPlayer() {
  const currentSong = useCurrentSong()
  const currentIndex = usePlayer((s) => s.index)
  const playerPanel = useUI((s) => s.playerPanel)

  const isClosing = useUI((s) => s.playerClosing)
  const [isWide, setIsWide] = useState(window.innerWidth >= 1000)

  // Drag-to-dismiss state
  const [dragY, setDragY] = useState(0)
  const dragStartY = useRef(0)
  const isDraggingDown = useRef(false)

  // Responsive breakpoint listener
  useEffect(() => {
    const handleResize = () => {
      setIsWide(window.innerWidth >= 1000)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const handleDismiss = ui.closePlayer

  // Pointer drag-down gesture on grabber / titlebar
  const onPointerDown = (e: React.PointerEvent) => {
    dragStartY.current = e.clientY
    isDraggingDown.current = true
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!isDraggingDown.current) return
    const deltaY = e.clientY - dragStartY.current
    if (deltaY > 0) {
      setDragY(deltaY)
    } else {
      setDragY(deltaY * 0.2) // slight resistance upward
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (!isDraggingDown.current) return
    isDraggingDown.current = false
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (dragY > 120) {
      handleDismiss()
    } else {
      setDragY(0)
    }
  }

  const onPointerCancel = () => {
    isDraggingDown.current = false
    setDragY(0)
  }

  // Fallback empty view when nothing is in queue
  if (!currentSong) {
    return (
      <div className={`full-player-overlay${isClosing ? ' closing' : ''}`} role="dialog" aria-modal="true">
        <PlayerBackground />
        <div className="player-titlebar drag">
          <CloseButton onClick={handleDismiss} />
          <button
            type="button"
            className="player-grabber-btn no-drag"
            onClick={handleDismiss}
            aria-label="Dismiss player"
          >
            <div className="player-grabber-pill" />
          </button>
          <div className="window-controls-spacer no-drag" />
        </div>

        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            zIndex: 10
          }}
        >
          <Music size={56} style={{ color: 'var(--label-3)' }} />
          <div style={{ fontSize: 22, fontWeight: 700 }}>Not Playing</div>
          <div style={{ fontSize: 15, color: 'var(--label-2)' }}>
            Select a song from your library to start playing.
          </div>
          <button
            type="button"
            className="round-glass-btn glass circle interactive"
            onPointerMove={trackGlassPointer}
            onClick={handleDismiss}
            style={{ marginTop: 24 }}
            aria-label="Close player"
          >
            <ChevronDown size={22} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`full-player-overlay${isClosing ? ' closing' : ''}`}
      style={{
        transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
        transition: isDraggingDown.current ? 'none' : 'transform 0.25s var(--spring)'
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Full music player"
    >
      {/* Background artwork/gradient/video */}
      <PlayerBackground song={currentSong} />

      {/* Draggable Titlebar Strip */}
      <div className="player-titlebar drag">
        <CloseButton onClick={handleDismiss} />
        <button
          type="button"
          className="player-grabber-btn no-drag"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onClick={handleDismiss}
          aria-label="Dismiss player"
          title="Dismiss player"
        >
          <div className="player-grabber-pill" />
        </button>

        {/* 150px clearance for native window controls at top right */}
        <div className="window-controls-spacer no-drag" />
      </div>

      {/* Content Area */}
      <div className="player-main-area">
        {isWide ? (
          /* Side-by-side Layout (wide >= 1000px, matches ipad-player.jpg) */
          <div className={`player-layout-wide${playerPanel !== 'none' ? ' with-panel' : ''}`}>
            {playerPanel === 'none' ? (
              <>
                <div className="player-artwork-column">
                  <PlayerArtwork song={currentSong} />
                </div>
                <div className="player-controls-column player-fade-in" key="controls">
                  <PlayerHeader song={currentSong} index={currentIndex} />
                  <PlayerScrubber song={currentSong} />
                  <PlayerTransport />
                  <PlayerVolume />
                  <PlayerBottomBar />
                </div>
              </>
            ) : (
              <>
                {/* Compact column keeps every control (incl. the panel toggles) reachable while a panel is open */}
                <div className="player-compact-column">
                  <div className="player-artwork-column">
                    <PlayerArtwork song={currentSong} />
                  </div>
                  <PlayerHeader song={currentSong} index={currentIndex} />
                  <PlayerScrubber song={currentSong} />
                  <PlayerTransport />
                  <PlayerBottomBar />
                </div>
                <div className="player-panel-slot" key={playerPanel}>
                  {playerPanel === 'queue' ? <QueuePanel /> : <LyricsPanel song={currentSong} />}
                </div>
              </>
            )}
          </div>
        ) : (
          /* Stacked Layout (narrow < 1000px) */
          <div className="player-layout-stacked">
            {playerPanel === 'queue' ? (
              <div className="player-panel-slot" key="queue">
                <QueuePanel />
              </div>
            ) : playerPanel === 'lyrics' ? (
              <div className="player-panel-slot" key="lyrics">
                <LyricsPanel song={currentSong} />
              </div>
            ) : (
              <div className="player-artwork-column player-fade-in" key="art">
                <PlayerArtwork song={currentSong} />
              </div>
            )}

            <div className="player-controls-column">
              <PlayerHeader song={currentSong} index={currentIndex} />
              <PlayerScrubber song={currentSong} />
              <PlayerTransport />
              <PlayerVolume />
              <PlayerBottomBar />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="round-glass-btn glass circle interactive player-close-btn no-drag"
      onPointerMove={trackGlassPointer}
      onClick={onClick}
      aria-label="Close player"
      title="Close player (Esc)"
    >
      <ChevronDown size={20} />
    </button>
  )
}
