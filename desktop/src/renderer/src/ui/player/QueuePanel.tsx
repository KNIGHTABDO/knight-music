import { useShallow } from 'zustand/react/shallow'
import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GripVertical, Repeat, Repeat1, Shuffle, Trash2 } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { player, useCurrentSong, usePlayer } from '@/core/playback/playerEngine'
import { useSettings } from '@/core/support/settings'
import { AutoMixQueueCard } from '../automix/AutoMixQueueCard'
import type { Song } from '@/core/api/models'
import { Artwork } from '../design/Artwork'

/**
 * Queue management panel (port of QueueView.swift):
 * "Playing Next" header with Clear, Shuffle/Repeat toggles,
 * collapsible History section, highlighted Now Playing row,
 * and upcoming queue with tap-to-jump, remove, and drag-and-drop reordering.
 */
export function QueuePanel() {
  const { queue, index, shuffleEnabled, repeatMode } = usePlayer(
    useShallow((s) => ({ queue: s.queue, index: s.index, shuffleEnabled: s.shuffleEnabled, repeatMode: s.repeatMode }))
  )
  const current = useCurrentSong()
  const autoMixEnabled = useSettings((s) => s.autoMixEnabled)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  const historySongs = queue.slice(0, Math.max(0, index)).slice(-20)
  const upcomingSongs = queue.slice(index + 1)
  const hasUpcoming = upcomingSongs.length > 0

  const scrollContainerRef = useRef<HTMLDivElement>(null)

  // Virtualizer for long queues (> 40 items)
  const isVirtualized = upcomingSongs.length > 40
  const rowVirtualizer = useVirtualizer({
    count: upcomingSongs.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 58,
    overscan: 10,
    useFlushSync: false
  })

  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat

  // Native pointer drag & drop reordering
  const handleDragStart = (e: React.DragEvent, fullQueueIndex: number) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(fullQueueIndex))
    setDraggedIndex(fullQueueIndex)
  }

  const handleDragOver = (e: React.DragEvent, fullQueueIndex: number) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverIndex !== fullQueueIndex) {
      setDragOverIndex(fullQueueIndex)
    }
  }

  const handleDrop = (e: React.DragEvent, targetFullQueueIndex: number) => {
    e.preventDefault()
    const fromIndexStr = e.dataTransfer.getData('text/plain')
    const fromIndex = Number(fromIndexStr)
    if (!Number.isNaN(fromIndex) && fromIndex !== targetFullQueueIndex) {
      player.moveInQueue(fromIndex, targetFullQueueIndex)
    }
    setDraggedIndex(null)
    setDragOverIndex(null)
  }

  const handleDragEnd = () => {
    setDraggedIndex(null)
    setDragOverIndex(null)
  }

  return (
    <div className="player-side-panel glass strong" role="region" aria-label="Playback Queue">
      {/* Header */}
      <div className="queue-panel-header">
        <div className="queue-panel-title">Playing Next</div>

        <div className="queue-header-actions">
          {hasUpcoming && (
            <button
              type="button"
              className="queue-clear-btn glass capsule interactive"
              onClick={() => player.clearUpNext()}
            >
              Clear
            </button>
          )}

          <button
            type="button"
            className={`action-btn${shuffleEnabled ? ' starred' : ''}`}
            onClick={() => player.toggleShuffle()}
            aria-label="Shuffle queue"
          >
            <Shuffle size={17} />
          </button>

          <button
            type="button"
            className={`action-btn${repeatMode !== 'off' ? ' starred' : ''}`}
            onClick={() => player.cycleRepeat()}
            aria-label={`Repeat: ${repeatMode}`}
          >
            <RepeatIcon size={17} />
          </button>
        </div>
      </div>

      {/* Main scroll list */}
      <div ref={scrollContainerRef} className="queue-scroll-container">
        {/* Collapsible History Section */}
        {historySongs.length > 0 && (
          <div>
            <button
              type="button"
              className="queue-history-toggle"
              onClick={() => setHistoryOpen(!historyOpen)}
            >
              <span>History ({historySongs.length})</span>
              {historyOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>

            {historyOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                {historySongs.map((song, i) => {
                  const historyStartIndex = index - historySongs.length
                  const actualQueueIndex = historyStartIndex + i
                  return (
                    <div
                      key={`hist-${song.id}-${i}`}
                      className="queue-row"
                      onClick={() => player.jump(actualQueueIndex)}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="queue-row-art">
                        <Artwork coverArt={song.coverArt} size={44} radius={6} />
                      </div>
                      <div className="queue-row-text">
                        <div className="queue-row-title one-line" style={{ opacity: 0.75 }}>
                          {song.title}
                        </div>
                        <div className="queue-row-sub one-line">{song.artist}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* Now Playing Row */}
        {current && (
          <div>
            <div className="queue-section-heading">Now Playing</div>
            <div className="queue-row current">
              <div className="queue-row-art">
                <Artwork coverArt={current.coverArt} size={44} radius={6} />
              </div>
              <div className="queue-row-text">
                <div className="queue-row-title one-line">{current.title}</div>
                <div className="queue-row-sub one-line">{current.artist}</div>
              </div>
            </div>
          </div>
        )}

        {/* Upcoming Section */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {autoMixEnabled && hasUpcoming && <AutoMixQueueCard />}
          <div className="queue-section-heading">Upcoming</div>

          {!hasUpcoming ? (
            <div style={{ padding: '16px 8px', fontSize: 14, color: 'var(--label-2)' }}>
              No upcoming songs in queue
            </div>
          ) : isVirtualized ? (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative'
              }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const offset = virtualRow.index
                const song = upcomingSongs[offset]
                const actualQueueIndex = index + 1 + offset
                const isOver = dragOverIndex === actualQueueIndex
                const isDragged = draggedIndex === actualQueueIndex
                return (
                  <div
                    key={`${song.id}-${actualQueueIndex}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`
                    }}
                  >
                    <QueueRowItem
                      song={song}
                      actualQueueIndex={actualQueueIndex}
                      isOver={isOver}
                      isDragged={isDragged}
                      onDragStart={(e) => handleDragStart(e, actualQueueIndex)}
                      onDragOver={(e) => handleDragOver(e, actualQueueIndex)}
                      onDrop={(e) => handleDrop(e, actualQueueIndex)}
                      onDragEnd={handleDragEnd}
                    />
                  </div>
                )
              })}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {upcomingSongs.map((song, offset) => {
                const actualQueueIndex = index + 1 + offset
                const isOver = dragOverIndex === actualQueueIndex
                const isDragged = draggedIndex === actualQueueIndex
                return (
                  <QueueRowItem
                    key={`${song.id}-${actualQueueIndex}`}
                    song={song}
                    actualQueueIndex={actualQueueIndex}
                    isOver={isOver}
                    isDragged={isDragged}
                    onDragStart={(e) => handleDragStart(e, actualQueueIndex)}
                    onDragOver={(e) => handleDragOver(e, actualQueueIndex)}
                    onDrop={(e) => handleDrop(e, actualQueueIndex)}
                    onDragEnd={handleDragEnd}
                  />
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

interface RowItemProps {
  song: Song
  actualQueueIndex: number
  isOver: boolean
  isDragged: boolean
  onDragStart: (e: React.DragEvent) => void
  onDragOver: (e: React.DragEvent) => void
  onDrop: (e: React.DragEvent) => void
  onDragEnd: (e: React.DragEvent) => void
}

function QueueRowItem({
  song,
  actualQueueIndex,
  isOver,
  isDragged,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}: RowItemProps) {
  return (
    <div
      className={`queue-row${isOver ? ' drag-over' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      style={{
        opacity: isDragged ? 0.4 : 1,
        outline: isOver ? '1px dashed var(--accent)' : undefined,
        background: isOver ? 'rgba(255, 255, 255, 0.12)' : undefined
      }}
    >
      <div
        className="queue-drag-handle"
        title="Drag to reorder"
        onClick={(e) => e.stopPropagation()}
      >
        <GripVertical size={16} />
      </div>

      <div
        style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, cursor: 'pointer' }}
        onClick={() => player.jump(actualQueueIndex)}
      >
        <div className="queue-row-art">
          <Artwork coverArt={song.coverArt} size={44} radius={6} />
        </div>
        <div className="queue-row-text">
          <div className="queue-row-title one-line">{song.title}</div>
          <div className="queue-row-sub one-line">{song.artist}</div>
        </div>
      </div>

      <button
        type="button"
        className="queue-remove-btn"
        title="Remove from queue"
        onClick={(e) => {
          e.stopPropagation()
          player.removeFromQueue(actualQueueIndex)
        }}
        aria-label="Remove"
      >
        <Trash2 size={16} />
      </button>
    </div>
  )
}
