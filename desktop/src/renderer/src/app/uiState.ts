import { create } from 'zustand'

/** Presentation state shared across the shell (UIState.swift). */
interface UIState {
  playerOpen: boolean
  /** Right-hand panel inside the full player. */
  playerPanel: 'none' | 'queue' | 'lyrics'
}

export const useUI = create<UIState>(() => ({ playerOpen: false, playerPanel: 'none' }))

export const ui = {
  openPlayer: () => useUI.setState({ playerOpen: true }),
  closePlayer: () => useUI.setState({ playerOpen: false }),
  setPlayerPanel: (panel: UIState['playerPanel']) => useUI.setState({ playerPanel: panel })
}
