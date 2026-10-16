import { useEffect } from 'react'
import { router } from '@/app/router'
import { ui, useUI } from '@/app/uiState'
import { player, usePlayer } from '@/core/playback/playerEngine'

function isEditable(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  const tag = el.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable
}

/**
 * Global keyboard shortcuts (Space, Arrows, Shift+Arrows, Volume, L, Q, Esc, Ctrl+F).
 * Mounted once in Shell.
 */
export function useGlobalHotkeys(): void {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      // Allow Ctrl+F / Cmd+F from anywhere
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        router.select('search')
        return
      }

      // Escape steps back: lyrics/queue panel first, then the full player
      if (e.key === 'Escape') {
        const { playerOpen, playerPanel } = useUI.getState()
        if (playerOpen) {
          e.preventDefault()
          if (playerPanel !== 'none') ui.setPlayerPanel('none')
          else ui.closePlayer()
        }
        return
      }

      // If typing inside an input/textarea/editable, ignore all music controls
      if (isEditable(e.target)) {
        return
      }

      // Space: Play/Pause
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault()
        player.togglePlayPause()
        return
      }

      // Shift + Left/Right: Previous / Next
      if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        if (e.key === 'ArrowLeft') {
          player.previous()
        } else {
          player.next()
        }
        return
      }

      // Left / Right: Seek ∓5 s
      if (!e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        const current = usePlayer.getState().currentTime
        const delta = e.key === 'ArrowLeft' ? -5 : 5
        player.seek(Math.max(0, current + delta))
        return
      }

      // Up / Down: Volume ∓5%
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        const current = usePlayer.getState().volume
        const delta = e.key === 'ArrowUp' ? 0.05 : -0.05
        player.setVolume(Math.min(1, Math.max(0, current + delta)))
        return
      }

      // L: Toggle lyrics
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault()
        const { playerOpen, playerPanel } = useUI.getState()
        if (!playerOpen) {
          ui.openPlayer()
          ui.setPlayerPanel('lyrics')
        } else {
          ui.setPlayerPanel(playerPanel === 'lyrics' ? 'none' : 'lyrics')
        }
        return
      }

      // Q: Toggle queue
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault()
        const { playerOpen, playerPanel } = useUI.getState()
        if (!playerOpen) {
          ui.openPlayer()
          ui.setPlayerPanel('queue')
        } else {
          ui.setPlayerPanel(playerPanel === 'queue' ? 'none' : 'queue')
        }
        return
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])
}
