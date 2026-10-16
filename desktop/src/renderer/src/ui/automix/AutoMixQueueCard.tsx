import { AudioWaveform, ChevronRight, Metronome } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { player, usePlayer } from '@/core/playback/playerEngine'
import { AutoMixPreview, openAutoMixPreview } from './AutoMixPreview'
import './automix.css'

export function AutoMixQueueCard() {
  // phase is subscribed so the card re-reads player.plannedMix whenever the plan changes.
  const { isAutoMixing, autoMixNote } = usePlayer(
    useShallow((s) => ({ isAutoMixing: s.isAutoMixing, autoMixNote: s.autoMix.note, phase: s.autoMix.phase }))
  )

  const plannedMix = player.plannedMix

  const getIcon = () => {
    switch (plannedMix?.plan.mode) {
      case 'beatmatch':
        return Metronome
      case 'crossfade':
      case 'gapless':
      default:
        return AudioWaveform
    }
  }

  const getTitle = () => {
    if (isAutoMixing) return 'Mixing into the next song'
    if (!plannedMix) return 'AutoMix'
    switch (plannedMix.plan.mode) {
      case 'beatmatch':
        return `Beat-matched into ${plannedMix.to.title}`
      case 'crossfade':
        return `Crossfade into ${plannedMix.to.title}`
      case 'gapless':
        return `Gapless into ${plannedMix.to.title}`
    }
  }

  const getSubtitle = () => {
    if (plannedMix) {
      if (plannedMix.plan.mode === 'beatmatch' && plannedMix.plan.reason) {
        const bpm = plannedMix.plan.reason.split(',')[0].trim()
        if (bpm) return bpm
      }
      return autoMixNote ?? 'Phrase-aligned blend'
    }
    return autoMixNote ?? 'Planning the next transition\u2026'
  }

  const IconComponent = getIcon()

  return (
    <>
      <div className="automix-queue-card" role="region" aria-label="AutoMix Transition Status">
        <div className={`automix-queue-card-icon${isAutoMixing ? ' pulse' : ''}`}>
          <IconComponent size={18} />
        </div>

        <div className="automix-queue-card-text">
          <div className="automix-queue-card-title one-line">{getTitle()}</div>
          <div className="automix-queue-card-sub one-line">{getSubtitle()}</div>
        </div>

        <button
          type="button"
          className="glass-button small automix-queue-card-btn"
          onClick={openAutoMixPreview}
          aria-label="Preview transition"
        >
          <span>Preview</span>
          <ChevronRight size={14} />
        </button>
      </div>

      <AutoMixPreview />
    </>
  )
}
