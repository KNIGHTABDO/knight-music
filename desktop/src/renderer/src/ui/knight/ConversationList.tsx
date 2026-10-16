import React, { useState } from 'react'
import { Check, Edit2, MoreVertical, SquarePen, Trash2 } from 'lucide-react'
import {
  type KnightConversation,
  useConversationStore
} from '@/core/hermes/conversationStore'

interface ConversationListProps {
  selectedId: string | null
  onSelect: (id: string) => void
  onNewChat: () => void
  isMobileFull?: boolean
}

function formatRelativeTime(isoDate: string): string {
  try {
    const date = new Date(isoDate)
    const now = Date.now()
    const diffMs = now - date.getTime()
    const diffSec = Math.floor(diffMs / 1000)
    const diffMin = Math.floor(diffSec / 60)
    const diffHours = Math.floor(diffMin / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffSec < 60) return 'Just now'
    if (diffMin < 60) return `${diffMin}m ago`
    if (diffHours < 24) {
      if (diffHours === 1) return '1 hour ago'
      return `${diffHours} hours ago`
    }
    if (diffDays === 1) return 'Yesterday'
    if (diffDays < 7) return `${diffDays}d ago`

    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  } catch {
    return ''
  }
}

export const ConversationList = React.memo(function ConversationList({
  selectedId,
  onSelect,
  onNewChat,
  isMobileFull = false
}: ConversationListProps) {
  const conversations = useConversationStore((s) => s.conversations)
  const store = useConversationStore()

  const [isEditing, setIsEditing] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // In-app dialogs
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [renameTarget, setRenameTarget] = useState<KnightConversation | null>(null)
  const [renameInput, setRenameInput] = useState('')

  // Context menu
  const [menuTarget, setMenuTarget] = useState<{
    convo: KnightConversation
    x: number
    y: number
  } | null>(null)

  const handleRowClick = (convo: KnightConversation) => {
    if (isEditing) {
      const next = new Set(selectedIds)
      if (next.has(convo.id)) {
        next.delete(convo.id)
      } else {
        next.add(convo.id)
      }
      setSelectedIds(next)
    } else {
      onSelect(convo.id)
    }
  }

  const handleContextMenu = (e: React.MouseEvent, convo: KnightConversation) => {
    e.preventDefault()
    e.stopPropagation()
    setMenuTarget({ convo, x: e.clientX, y: e.clientY })
  }

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return
    await store.deleteMany(Array.from(selectedIds))
    setSelectedIds(new Set())
    if (useConversationStore.getState().conversations.length === 0) {
      setIsEditing(false)
    }
  }

  const handleClearAll = async () => {
    setShowClearConfirm(false)
    await store.deleteAll()
    setSelectedIds(new Set())
    setIsEditing(false)
  }

  const handleSaveRename = async () => {
    if (!renameTarget) return
    const trimmed = renameInput.trim()
    if (trimmed) {
      await store.rename(renameTarget.id, trimmed)
    }
    setRenameTarget(null)
    setRenameInput('')
  }

  return (
    <div className={`knight-sidebar ${isMobileFull ? 'mobile-full' : ''}`}>
      {/* Header Toolbar */}
      <div className="knight-sidebar-header">
        <span className="knight-sidebar-title">Chats</span>

        <div className="knight-sidebar-actions">
          {isEditing ? (
            <>
              <button
                type="button"
                className="glass-button small"
                onClick={handleDeleteSelected}
                disabled={selectedIds.size === 0}
                style={{
                  color: selectedIds.size > 0 ? 'var(--accent)' : 'var(--label-3)',
                  height: 30,
                  padding: '0 10px',
                  fontSize: 13
                }}
              >
                Delete{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
              </button>

              <button
                type="button"
                className="glass-button small"
                onClick={() => {
                  setIsEditing(false)
                  setSelectedIds(new Set())
                }}
                style={{ height: 30, padding: '0 10px', fontSize: 13 }}
              >
                Done
              </button>
            </>
          ) : (
            <>
              {conversations.length > 0 && (
                <>
                  <button
                    type="button"
                    className="glass-button small icon"
                    onClick={() => setIsEditing(true)}
                    title="Select chats"
                    aria-label="Edit"
                    style={{ height: 30, width: 30 }}
                  >
                    <Edit2 size={14} />
                  </button>

                  <button
                    type="button"
                    className="glass-button small icon"
                    onClick={() => setShowClearConfirm(true)}
                    title="Clear All Chats"
                    aria-label="Clear All"
                    style={{ height: 30, width: 30 }}
                  >
                    <MoreVertical size={14} />
                  </button>
                </>
              )}

              <button
                type="button"
                className="glass-button small icon prominent"
                onClick={onNewChat}
                title="New Chat"
                aria-label="New Chat"
                style={{ height: 30, width: 30 }}
              >
                <SquarePen size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Conversations List */}
      <div className="knight-convo-list">
        {conversations.map((convo) => {
          const isSelected = selectedId === convo.id
          const isChecked = selectedIds.has(convo.id)
          const lastMsg = convo.messages[convo.messages.length - 1]?.text ?? ''

          return (
            <div
              key={convo.id}
              className={`knight-convo-item ${isSelected ? 'selected' : ''}`}
              onClick={() => handleRowClick(convo)}
              onContextMenu={(e) => handleContextMenu(e, convo)}
            >
              {isEditing && (
                <div className={`knight-select-check ${isChecked ? 'checked' : ''}`}>
                  {isChecked && <Check size={12} strokeWidth={3} />}
                </div>
              )}

              <div className="knight-convo-content">
                <div className="knight-convo-top">
                  <span className="knight-convo-title">{convo.title}</span>
                  <span className="knight-convo-time">
                    {formatRelativeTime(convo.updatedAt)}
                  </span>
                </div>

                {lastMsg && <span className="knight-convo-snippet">{lastMsg}</span>}
              </div>
            </div>
          )
        })}

        {conversations.length === 0 && (
          <div
            style={{
              padding: '30px 16px',
              textAlign: 'center',
              color: 'var(--label-3)',
              fontSize: 14
            }}
          >
            No chats yet
          </div>
        )}
      </div>

      {/* Right-click Popover Menu */}
      {menuTarget && (
        <div
          className="knight-popover-menu"
          style={{ left: menuTarget.x, top: menuTarget.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="knight-menu-item"
            onClick={() => {
              setRenameTarget(menuTarget.convo)
              setRenameInput(menuTarget.convo.title)
              setMenuTarget(null)
            }}
          >
            <Edit2 size={14} />
            <span>Rename…</span>
          </button>
          <div className="knight-menu-divider" />
          <button
            type="button"
            className="knight-menu-item destructive"
            onClick={async () => {
              const id = menuTarget.convo.id
              setMenuTarget(null)
              await store.delete(id)
            }}
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        </div>
      )}

      {/* Rename Dialog Modal */}
      {renameTarget && (
        <div
          className="settings-modal-backdrop"
          onClick={() => {
            setRenameTarget(null)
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
                if (e.key === 'Enter') void handleSaveRename()
                if (e.key === 'Escape') setRenameTarget(null)
              }}
            />
            <div className="settings-modal-actions">
              <button
                type="button"
                className="settings-btn cancel"
                onClick={() => {
                  setRenameTarget(null)
                  setRenameInput('')
                }}
              >
                Cancel
              </button>
              <button type="button" className="settings-btn primary" onClick={handleSaveRename}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Confirmation Modal */}
      {showClearConfirm && (
        <div className="settings-modal-backdrop" onClick={() => setShowClearConfirm(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Clear All Chats</h3>
            <p className="settings-modal-desc">
              Are you sure you want to delete all chats? This action cannot be undone.
            </p>
            <div className="settings-modal-actions">
              <button
                type="button"
                className="settings-btn cancel"
                onClick={() => setShowClearConfirm(false)}
              >
                Cancel
              </button>
              <button type="button" className="settings-btn destructive" onClick={handleClearAll}>
                Clear All Chats
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
