import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  ArrowRightToLine,
  AudioWaveform,
  CheckCircle2,
  FastForward,
  Hourglass,
  ListMusic,
  ListPlus,
  Metronome,
  Music,
  Play,
  Sliders,
  X
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { usePlayer, player } from '@/core/playback/playerEngine'
import { useSettings, updateSettings } from '@/core/support/settings'
import { autoMixClient } from '@/core/automix/autoMixClient'
import type { AutoMixTrackSummary, PlannedMix } from '@/core/automix/plan'
import { formatTime } from '../design/format'
import { Artwork } from '../design/Artwork'
import { AutoMixTimeline } from './AutoMixTimeline'
import { getSongsByIds, playAutoMixShowcase } from '@/core/automix/showcase'
import type { Song } from '@/core/api/models'
import './automix.css'

interface AutoMixPreviewStore {
  isOpen: boolean
  open: () => void
  close: () => void
}

export const useAutoMixPreview = create<AutoMixPreviewStore>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false })
}))

export const openAutoMixPreview = () => useAutoMixPreview.getState().open()
export const closeAutoMixPreview = () => useAutoMixPreview.getState().close()

export function AutoMixPreview() {
  const { isOpen, close } = useAutoMixPreview()
  const s = useSettings()
  const { currentSongId, currentTime, autoMixPhase } = usePlayer(
    useShallow((state) => ({
      currentSongId: state.queue[state.index]?.id,
      currentTime: state.currentTime,
      autoMixPhase: state.autoMix.phase
    }))
  )

  const [shown, setShown] = useState<PlannedMix | null>(null)
  const [summaryA, setSummaryA] = useState<AutoMixTrackSummary | undefined>()
  const [summaryB, setSummaryB] = useState<AutoMixTrackSummary | undefined>()
  const [matches, setMatches] = useState<Song[]>([])
  const [matchesFor, setMatchesFor] = useState<string | null>(null)
  const [isLoadingShowcase, setIsLoadingShowcase] = useState(false)
  const [isPreviewing, setIsPreviewing] = useState(false)

  // Track planned mix
  useEffect(() => {
    const planned = player.plannedMix
    if (planned && (!isPreviewing || !shown)) {
      setShown(planned)
    }
  }, [player.plannedMix, isPreviewing, shown])

  // Fetch summaries for shown transition
  useEffect(() => {
    if (!shown) {
      setSummaryA(undefined)
      setSummaryB(undefined)
      return
    }

    let active = true
    void (async () => {
      const [sa, sb] = await Promise.all([
        autoMixClient.analysis(shown.from.id),
        autoMixClient.analysis(shown.to.id)
      ])
      if (active) {
        setSummaryA(sa)
        setSummaryB(sb)
      }
    })()

    return () => {
      active = false
    }
  }, [shown?.from.id, shown?.to.id])

  // Fetch beat-match matches for current song
  useEffect(() => {
    if (!currentSongId || matchesFor === currentSongId) return
    setMatchesFor(currentSongId)

    let active = true
    void (async () => {
      const ids = await autoMixClient.matches(currentSongId, 12)
      if (!active) return
      const songs = await getSongsByIds(ids)
      if (active) {
        setMatches(songs)
      }
    })()

    return () => {
      active = false
    }
  }, [currentSongId, matchesFor])

  // Keyboard Esc listener
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, close])

  if (!isOpen) return null

  // Compute preview state for action button
  const getPreviewState = (): 'ready' | 'mixing' | 'done' | 'unavailable' => {
    if (!shown) return 'unavailable'
    if (currentSongId === shown.to.id) return 'done'
    if (currentSongId === shown.from.id && shown.plan.a && currentTime >= shown.plan.a.start - 0.2) {
      return 'mixing'
    }
    if (player.plannedMix === shown && autoMixPhase === 'planned') {
      return 'ready'
    }
    return 'unavailable'
  }

  const previewState = getPreviewState()

  const handleBottomAction = () => {
    if (previewState === 'done') {
      setIsPreviewing(false)
      if (player.plannedMix) {
        setShown(player.plannedMix)
      }
    } else {
      setIsPreviewing(true)
      player.previewAutoMix()
    }
  }

  const handlePlayShowcase = async () => {
    setIsLoadingShowcase(true)
    try {
      setIsPreviewing(false)
      await playAutoMixShowcase()
    } finally {
      setIsLoadingShowcase(false)
    }
  }

  // Calculate 2x2 stats
  const a = shown?.plan.a
  const b = shown?.plan.b
  const rateA = a?.rate ?? 1
  const rateB = b?.rate ?? 1
  const overlap = a ? ((a.stop ?? a.start) - a.start) / rateA : 0
  const stretchA = (rateA - 1) * 100
  const stretchB = (rateB - 1) * 100

  const barsText = () => {
    if (!shown) return '—'
    if (shown.plan.mode === 'beatmatch' && shown.plan.reason) {
      const parts = shown.plan.reason.split(',')
      if (parts.length > 1) {
        return parts[1].trim()
      }
    }
    return shown.plan.mode === 'crossfade' ? 'phrase-aligned' : '—'
  }

  return createPortal(
    <div className="automix-modal-backdrop" onClick={close}>
      <div className="automix-modal-card glass strong" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="automix-modal-header">
          <div className="automix-modal-header-left">
            <span className="automix-modal-title">AutoMix</span>
            <label className="settings-switch" title="Toggle AutoMix">
              <input
                type="checkbox"
                checked={s.autoMixEnabled}
                onChange={(e) => updateSettings({ autoMixEnabled: e.target.checked })}
              />
              <span className="settings-slider" />
            </label>
          </div>

          <button
            type="button"
            className="glass-button small circle"
            onClick={close}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="automix-modal-body">
          {!s.autoMixEnabled ? (
            <div className="automix-modal-empty">
              <AudioWaveform size={44} style={{ color: 'var(--label-3, rgba(255,255,255,0.4))' }} />
              <div className="automix-modal-empty-title">AutoMix is off</div>
              <div className="automix-modal-empty-desc">
                Turn it on to blend songs into each other like a DJ, with beats matched and tempos eased together.
              </div>
              <button
                type="button"
                className="glass-button prominent"
                onClick={() => updateSettings({ autoMixEnabled: true })}
              >
                Turn On AutoMix
              </button>
            </div>
          ) : shown ? (
            <>
              {/* Pair Header */}
              <div className="automix-pair-section">
                <div className="automix-mode-badge">
                  {shown.plan.mode === 'beatmatch' ? (
                    <>
                      <Metronome size={15} />
                      <span>Beat-matched blend</span>
                    </>
                  ) : shown.plan.mode === 'crossfade' ? (
                    <>
                      <AudioWaveform size={15} />
                      <span>Smooth crossfade</span>
                    </>
                  ) : (
                    <>
                      <ArrowRightToLine size={15} />
                      <span>Gapless</span>
                    </>
                  )}
                </div>

                <div className="automix-pair-row">
                  {/* Song A */}
                  <div className="automix-song-col">
                    <div className="automix-song-art-wrap">
                      <Artwork coverArt={shown.from.coverArt} size={160} radius={10} />
                    </div>
                    <div>
                      <div className="automix-song-col-role">NOW</div>
                      <div className="automix-song-col-title one-line">{shown.from.title}</div>
                      <div className="automix-song-col-artist one-line">{shown.from.artist}</div>
                    </div>
                    <div className="automix-chips-row">
                      <div className="automix-chip">
                        {summaryA?.bpm ? `${Math.round(summaryA.bpm)} BPM` : '— BPM'}
                      </div>
                      <div className="automix-chip">{summaryA?.key?.camelot ?? '—'}</div>
                    </div>
                  </div>

                  <ArrowRight size={22} className="automix-pair-arrow" />

                  {/* Song B */}
                  <div className="automix-song-col">
                    <div className="automix-song-art-wrap">
                      <Artwork coverArt={shown.to.coverArt} size={160} radius={10} />
                    </div>
                    <div>
                      <div className="automix-song-col-role">NEXT</div>
                      <div className="automix-song-col-title one-line">{shown.to.title}</div>
                      <div className="automix-song-col-artist one-line">{shown.to.artist}</div>
                    </div>
                    <div className="automix-chips-row">
                      <div className="automix-chip">
                        {summaryB?.bpm ? `${Math.round(summaryB.bpm)} BPM` : '— BPM'}
                      </div>
                      <div className="automix-chip">{summaryB?.key?.camelot ?? '—'}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Timeline Card */}
              <AutoMixTimeline
                mix={shown}
                summaryA={summaryA}
                summaryB={summaryB}
                isVisible={isOpen}
              />

              {/* 2x2 Stats Grid */}
              <div className="automix-stats-grid">
                <div className="automix-stat-tile">
                  <div className="automix-stat-label">Blend starts</div>
                  <div className="automix-stat-value">
                    {a ? formatTime(a.start) : '—'}
                  </div>
                  <div className="automix-stat-detail one-line">into {shown.from.title}</div>
                </div>

                <div className="automix-stat-tile">
                  <div className="automix-stat-label">Overlap</div>
                  <div className="automix-stat-value">
                    {Math.max(overlap, 0).toFixed(1)} s
                  </div>
                  <div className="automix-stat-detail one-line">{barsText()}</div>
                </div>

                <div className="automix-stat-tile">
                  <div className="automix-stat-label">Tempo now</div>
                  <div className="automix-stat-value">
                    {stretchA >= 0 ? `+${stretchA.toFixed(1)}%` : `${stretchA.toFixed(1)}%`}
                  </div>
                  <div className="automix-stat-detail">pitch kept</div>
                </div>

                <div className="automix-stat-tile">
                  <div className="automix-stat-label">Tempo next</div>
                  <div className="automix-stat-value">
                    {stretchB >= 0 ? `+${stretchB.toFixed(1)}%` : `${stretchB.toFixed(1)}%`}
                  </div>
                  <div className="automix-stat-detail">eases back after</div>
                </div>
              </div>

              {/* How it sounds */}
              <div className="automix-explanation-section">
                <div className="automix-section-heading">How it sounds</div>
                {shown.plan.mode === 'beatmatch' ? (
                  <>
                    <div className="automix-explanation-row">
                      <Metronome size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        Both songs are nudged to one tempo, so their beats land together. Pitch doesn’t change.
                      </div>
                    </div>
                    <div className="automix-explanation-row">
                      <Music size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        The next song starts on the first beat of a new phrase, with its bass held back.
                      </div>
                    </div>
                    <div className="automix-explanation-row">
                      <ArrowLeftRight size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        On the middle downbeat the basslines swap, then the current song fades out.
                      </div>
                    </div>
                    <div className="automix-explanation-row">
                      <Activity size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        Afterwards the next song eases back to its own tempo.
                      </div>
                    </div>
                  </>
                ) : shown.plan.mode === 'crossfade' ? (
                  <>
                    <div className="automix-explanation-row">
                      <AudioWaveform size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        These tempos are too far apart to match beat for beat, so AutoMix crossfades on a phrase.
                      </div>
                    </div>
                    <div className="automix-explanation-row">
                      <Sliders size={18} className="automix-explanation-icon" />
                      <div className="automix-explanation-text">
                        The current song is softened with a sweeping filter while the next one rises.
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="automix-explanation-row">
                    <ArrowRightToLine size={18} className="automix-explanation-icon" />
                    <div className="automix-explanation-text">
                      These tracks are meant to run into each other, so they play gapless.
                    </div>
                  </div>
                )}
              </div>

              {/* Suggestions */}
              {matches.length > 0 && (
                <div className="automix-matches-section">
                  <div className="automix-section-heading">Blends beat-matched from here</div>
                  <div className="automix-matches-sub">Tap one to play it next, then play the transition.</div>
                  <div className="automix-matches-list">
                    {matches.map((song) => {
                      const isNext = shown.to.id === song.id
                      return (
                        <button
                          key={song.id}
                          type="button"
                          className="automix-match-row"
                          onClick={() => {
                            setIsPreviewing(false)
                            player.enqueue([song], true)
                          }}
                        >
                          <Artwork coverArt={song.coverArt} size={44} radius={6} />
                          <div className="automix-match-text">
                            <div className="automix-match-title one-line">{song.title}</div>
                            <div className="automix-match-artist one-line">{song.artist}</div>
                          </div>
                          <div className="automix-match-icon">
                            {isNext ? <CheckCircle2 size={18} /> : <ListPlus size={18} />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Showcase Button */}
              <button
                type="button"
                className="automix-showcase-card glass"
                onClick={handlePlayShowcase}
                disabled={isLoadingShowcase}
              >
                <div className="automix-showcase-icon">
                  {isLoadingShowcase ? <Hourglass size={24} /> : <ListMusic size={24} />}
                </div>
                <div className="automix-showcase-text">
                  <div className="automix-showcase-title">Play the AutoMix Showcase</div>
                  <div className="automix-showcase-sub">
                    A playlist where every song blends beat-matched into the next, kept up to date as your library is analysed.
                  </div>
                </div>
              </button>
            </>
          ) : (
            <div className="automix-modal-empty">
              <AudioWaveform size={44} style={{ color: 'var(--accent)' }} />
              <div className="automix-modal-empty-desc">
                Play something with a song up next to see its transition.
              </div>
              <button
                type="button"
                className="automix-showcase-card glass"
                onClick={handlePlayShowcase}
                disabled={isLoadingShowcase}
                style={{ marginTop: 20 }}
              >
                <div className="automix-showcase-icon">
                  {isLoadingShowcase ? <Hourglass size={24} /> : <ListMusic size={24} />}
                </div>
                <div className="automix-showcase-text">
                  <div className="automix-showcase-title">Play the AutoMix Showcase</div>
                  <div className="automix-showcase-sub">
                    A playlist where every song blends beat-matched into the next, kept up to date as your library is analysed.
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>

        {/* Bottom Action Bar */}
        {s.autoMixEnabled && shown && (
          <div className="automix-modal-bottom">
            <button
              type="button"
              className="automix-bottom-btn glass-button prominent"
              onClick={handleBottomAction}
              disabled={previewState === 'mixing' || (previewState === 'unavailable' && !isPreviewing)}
            >
              {previewState === 'ready' ? (
                <>
                  <Play size={17} />
                  <span>Play Transition</span>
                </>
              ) : previewState === 'mixing' ? (
                <>
                  <AudioWaveform size={17} />
                  <span>Mixing…</span>
                </>
              ) : previewState === 'done' ? (
                <>
                  <FastForward size={17} />
                  <span>{player.plannedMix ? 'Show Next Transition' : 'Transition Played'}</span>
                </>
              ) : (
                <>
                  <Hourglass size={17} />
                  <span>Preparing…</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
