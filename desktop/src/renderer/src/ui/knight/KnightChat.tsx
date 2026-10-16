import React, { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Edit2, MoreVertical, SquarePen, Trash2 } from 'lucide-react'
import { useConversationStore } from '@/core/hermes/conversationStore'
import { hermesService, useHermesLive } from '@/core/hermes/hermesService'
import { MessageRow } from './MessageRow'
import { Composer } from './Composer'
import { ToolStepPill } from './ToolStepPill'
import { MarkdownContent } from './MarkdownContent'

interface KnightChatProps {
  conversationId: string
  initialDraft?: string
  onBack?: () => void
  onNewChat: () => void
  showBackButton?: boolean
}

export const KnightChat = React.memo(function KnightChat({
  conversationId,
  initialDraft,
  onBack,
  onNewChat,
  showBackButton = false
}: KnightChatProps) {
  const conversation = useConversationStore((s) => s.getConversation(conversationId))
  const store = useConversationStore()

  const activeConversationId = useHermesLive((s) => s.activeConversationId)
  const isRunning = useHermesLive((s) => s.isRunning)
  const currentStreamingText = useHermesLive((s) => s.currentStreamingText)
  const activeToolSteps = useHermesLive((s) => s.activeToolSteps)

  const isStreamingThis = isRunning && activeConversationId === conversationId

  const [composerText, setComposerText] = useState(initialDraft ?? '')
  const [showMenu, setShowMenu] = useState(false)
  const [showRenameModal, setShowRenameModal] = useState(false)
  const [renameInput, setRenameInput] = useState('')
  const [showDeleteModal, setShowDeleteModal] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const userScrolledUpRef = useRef(false)

  // Set draft if provided and conversation is empty
  useEffect(() => {
    if (initialDraft && (!conversation || conversation.messages.length === 0)) {
      setComposerText(initialDraft)
    }
  }, [initialDraft, conversation])

  // Track if user scrolled up
  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    userScrolledUpRef.current = distanceToBottom > 100
  }

  // Auto-scroll to bottom unless user scrolled up
  const scrollToBottom = (smooth = true) => {
    if (!userScrolledUpRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' })
    }
  }

  useEffect(() => {
    scrollToBottom(true)
  }, [conversation?.messages.length, currentStreamingText, activeToolSteps.length])

  // Scroll to bottom on initial mount
  useEffect(() => {
    userScrolledUpRef.current = false
    scrollToBottom(false)
  }, [conversationId])

  const handleSend = async (text: string) => {
    userScrolledUpRef.current = false
    setComposerText('')
    await hermesService.send(conversationId, text)
  }

  const handleStop = () => {
    void hermesService.stop()
  }

  const handleEditAndResend = (text: string) => {
    setComposerText(text)
  }

  const handleRename = async () => {
    const trimmed = renameInput.trim()
    if (trimmed) {
      await store.rename(conversationId, trimmed)
    }
    setShowRenameModal(false)
    setRenameInput('')
  }

  const handleDelete = async () => {
    setShowDeleteModal(false)
    if (isStreamingThis) {
      await hermesService.stop()
    }
    await store.delete(conversationId)
    onBack?.()
  }

  return (
    <div className="knight-main">
      {/* Top Bar */}
      <div className="knight-chat-header">
        <div className="knight-chat-title-box">
          {showBackButton && onBack && (
            <button
              type="button"
              className="glass-button small icon"
              onClick={onBack}
              title="Back to chats"
              aria-label="Back"
              style={{ width: 32, height: 32 }}
            >
              <ChevronLeft size={18} />
            </button>
          )}
          <span className="knight-chat-title">{conversation?.title ?? 'Knight'}</span>
        </div>

        <div className="knight-chat-actions">
          <div className="knight-menu-anchor">
            <button
              type="button"
              className="glass-button small icon"
              onClick={() => setShowMenu((prev) => !prev)}
              title="Chat menu"
              aria-label="Menu"
              style={{ width: 32, height: 32 }}
            >
              <MoreVertical size={16} />
            </button>

            {showMenu && (
              <div
                className="knight-popover-menu"
                style={{ right: 0, top: 38 }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="knight-menu-item"
                  onClick={() => {
                    setShowMenu(false)
                    setRenameInput(conversation?.title ?? '')
                    setShowRenameModal(true)
                  }}
                >
                  <Edit2 size={14} />
                  <span>Rename Chat…</span>
                </button>

                <button
                  type="button"
                  className="knight-menu-item"
                  onClick={() => {
                    setShowMenu(false)
                    onNewChat()
                  }}
                >
                  <SquarePen size={14} />
                  <span>New Chat</span>
                </button>

                <div className="knight-menu-divider" />

                <button
                  type="button"
                  className="knight-menu-item destructive"
                  onClick={() => {
                    setShowMenu(false)
                    setShowDeleteModal(true)
                  }}
                >
                  <Trash2 size={14} />
                  <span>Delete Chat</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div ref={scrollRef} className="knight-chat-scroll" onScroll={handleScroll}>
        {/* The running placeholder is persisted for recovery; the live row below draws it. */}
        {conversation?.messages
          .filter((message) => !(isStreamingThis && message.status === 'running'))
          .map((message) => (
          <MessageRow
            key={message.id}
            conversationId={conversationId}
            message={message}
            onEditAndResend={handleEditAndResend}
          />
        ))}

        {/* Live Active Streaming Message */}
        {isStreamingThis && (
          <div className="knight-msg-row assistant">
            <div className="knight-assistant-container">
              {currentStreamingText.length === 0 && activeToolSteps.length === 0 ? (
                // 3-dot typing indicator before first token
                <div className="knight-typing-indicator">
                  <div className="knight-typing-dot" />
                  <div className="knight-typing-dot" />
                  <div className="knight-typing-dot" />
                </div>
              ) : (
                <>
                  {currentStreamingText.length > 0 && (
                    <div className="knight-assistant-text">
                      <MarkdownContent content={currentStreamingText} />
                    </div>
                  )}

                  {activeToolSteps.length > 0 && (
                    <div className="knight-tool-steps">
                      {activeToolSteps.map((step) => (
                        <ToolStepPill key={step.id} step={step} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        <div ref={bottomRef} style={{ height: 1 }} />
      </div>

      {/* Floating Composer */}
      <Composer
        value={composerText}
        onChange={setComposerText}
        onSend={handleSend}
        onStop={handleStop}
        isStreaming={isStreamingThis}
      />

      {/* Rename Dialog Modal */}
      {showRenameModal && (
        <div
          className="settings-modal-backdrop"
          onClick={() => {
            setShowRenameModal(false)
            setRenameInput('')
          }}
        >
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Rename Chat</h3>
            <input
              className="settings-input"
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              placeholder="Title"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRename()
                if (e.key === 'Escape') setShowRenameModal(false)
              }}
            />
            <div className="settings-modal-actions">
              <button
                type="button"
                className="settings-btn cancel"
                onClick={() => {
                  setShowRenameModal(false)
                  setRenameInput('')
                }}
              >
                Cancel
              </button>
              <button type="button" className="settings-btn primary" onClick={handleRename}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Chat Confirmation Modal */}
      {showDeleteModal && (
        <div className="settings-modal-backdrop" onClick={() => setShowDeleteModal(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Delete Chat</h3>
            <p className="settings-modal-desc">
              Are you sure you want to delete this chat? This action cannot be undone.
            </p>
            <div className="settings-modal-actions">
              <button
                type="button"
                className="settings-btn cancel"
                onClick={() => setShowDeleteModal(false)}
              >
                Cancel
              </button>
              <button type="button" className="settings-btn destructive" onClick={handleDelete}>
                Delete Chat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
