import { create } from 'zustand'

/** Presentation state shared across the shell (UIState.swift). */
interface UIState {
  playerOpen: boolean
  /** True while the full player plays its exit animation (it is still mounted). */
  playerClosing: boolean
  /** Right-hand panel inside the full player. */
  playerPanel: 'none' | 'queue' | 'lyrics'
}

/** Matches the `full-player-exit` keyframes in player.css. */
const PLAYER_EXIT_MS = 280

export const useUI = create<UIState>(() => ({ playerOpen: false, playerClosing: false, playerPanel: 'none' }))

let closeTimer: ReturnType<typeof setTimeout> | undefined

export const ui = {
  openPlayer: () => {
    clearTimeout(closeTimer)
    useUI.setState({ playerOpen: true, playerClosing: false })
  },
  /** Animated dismiss: every caller (Esc, chevron, menus) gets the same exit motion. */
  closePlayer: () => {
    const { playerOpen, playerClosing } = useUI.getState()
    if (!playerOpen || playerClosing) return
    useUI.setState({ playerClosing: true })
    closeTimer = setTimeout(() => useUI.setState({ playerOpen: false, playerClosing: false }), PLAYER_EXIT_MS)
  },
  setPlayerPanel: (panel: UIState['playerPanel']) => useUI.setState({ playerPanel: panel })
}
