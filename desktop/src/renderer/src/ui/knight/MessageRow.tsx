import React, { useEffect, useRef, useState } from 'react'
import { Copy, Edit3, Trash2 } from 'lucide-react'
import type { KnightMessage } from '@/core/hermes/conversationStore'
import { useConversationStore } from '@/core/hermes/conversationStore'
import { toast } from '@/core/support/toasts'
import { MarkdownContent } from './MarkdownContent'
import { ToolStepPill } from './ToolStepPill'
import { AddedTracksShelf } from './AddedTracksShelf'

interface MessageRowProps {
  conversationId: string
  message: KnightMessage
  onEditAndResend?: (text: string) => void
}

interface MenuPosition {
  x: number
  y: number
}

export const MessageRow = React.memo(function MessageRow({
  conversationId,
  message,
  onEditAndResend
}: MessageRowProps) {
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setMenuPos({ x: e.clientX, y: e.clientY })
  }

  useEffect(() => {
    if (!menuPos) return
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuPos(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuPos(null)
    }

    window.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuPos])

  const handleCopy = async () => {
    setMenuPos(null)
    try {
      await navigator.clipboard.writeText(message.text)
      toast('Copied to clipboard', 'info')
    } catch {
      toast('Failed to copy', 'error')
    }
  }

  const handleEditResend = () => {
    setMenuPos(null)
    onEditAndResend?.(message.text)
  }

  const handleDelete = async () => {
    setMenuPos(null)
    await useConversationStore.getState().deleteMessage(conversationId, message.id)
  }

  if (message.role === 'user') {
    return (
      <div className="knight-msg-row user" onContextMenu={handleContextMenu}>
        <div className="knight-user-bubble">{message.text}</div>

        {menuPos && (
          <div
            ref={menuRef}
            className="knight-popover-menu"
            style={{ left: menuPos.x, top: menuPos.y }}
          >
            <button type="button" className="knight-menu-item" onClick={handleCopy}>
              <Copy size={14} />
              <span>Copy</span>
            </button>
            {onEditAndResend && (
              <button type="button" className="knight-menu-item" onClick={handleEditResend}>
                <Edit3 size={14} />
                <span>Edit & Resend</span>
              </button>
            )}
            <div className="knight-menu-divider" />
            <button
              type="button"
              className="knight-menu-item destructive"
              onClick={handleDelete}
            >
              <Trash2 size={14} />
              <span>Delete Message</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  // Assistant message
  return (
    <div className="knight-msg-row assistant" onContextMenu={handleContextMenu}>
      <div className="knight-assistant-container">
        {message.text && (
          <div className="knight-assistant-text">
            <MarkdownContent content={message.text} />
          </div>
        )}

        {message.toolSteps.length > 0 && (
          <div className="knight-tool-steps">
            {message.toolSteps.map((step) => (
              <ToolStepPill key={step.id} step={step} />
            ))}
          </div>
        )}

        {message.addedTracks.length > 0 && (
          <AddedTracksShelf conversationId={conversationId} message={message} />
        )}

        {menuPos && (
          <div
            ref={menuRef}
            className="knight-popover-menu"
            style={{ left: menuPos.x, top: menuPos.y }}
          >
            <button type="button" className="knight-menu-item" onClick={handleCopy}>
              <Copy size={14} />
              <span>Copy</span>
            </button>
            <div className="knight-menu-divider" />
            <button
              type="button"
              className="knight-menu-item destructive"
              onClick={handleDelete}
            >
              <Trash2 size={14} />
              <span>Delete Message</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
})
