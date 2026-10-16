import React, { useEffect, useRef } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { trackGlassPointer } from '@/ui/design/GlassFilters'

interface ComposerProps {
  value: string
  onChange: (val: string) => void
  onSend: (text: string) => void
  onStop: () => void
  isStreaming: boolean
  placeholder?: string
}

export const Composer = React.memo(function Composer({
  value,
  onChange,
  onSend,
  onStop,
  isStreaming,
  placeholder = 'Ask Knight…'
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const newHeight = Math.min(el.scrollHeight, 120)
    el.style.height = `${Math.max(24, newHeight)}px`
  }, [value])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!isStreaming && value.trim()) {
        onSend(value)
      }
    }
  }

  const handleButtonClick = () => {
    if (isStreaming) {
      onStop()
    } else if (value.trim()) {
      onSend(value)
    }
  }

  const canSend = value.trim().length > 0 && !isStreaming

  return (
    <div className="knight-composer-container">
      <div
        className="knight-composer-capsule glass capsule interactive"
        onPointerMove={trackGlassPointer}
      >
        <textarea
          ref={textareaRef}
          className="knight-composer-textarea"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
        />

        {isStreaming ? (
          <button
            type="button"
            className="knight-send-btn"
            onClick={handleButtonClick}
            title="Stop generating"
            aria-label="Stop"
            style={{ background: 'var(--accent)' }}
          >
            <Square size={13} fill="currentColor" strokeWidth={0} />
          </button>
        ) : (
          <button
            type="button"
            className="knight-send-btn"
            onClick={handleButtonClick}
            disabled={!canSend}
            title="Send prompt"
            aria-label="Send"
          >
            <ArrowUp size={16} strokeWidth={2.5} />
          </button>
        )}
      </div>
    </div>
  )
})
