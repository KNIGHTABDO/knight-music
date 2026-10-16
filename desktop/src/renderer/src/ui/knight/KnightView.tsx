import { useEffect, useState } from 'react'
import { ArrowUpRight, Sparkle, Sparkles } from 'lucide-react'
import { router } from '@/app/router'
import { useUI } from '@/app/uiState'
import { Page } from '@/ui/design/Page'
import { useHermesSettings } from '@/core/hermes/hermesSettings'
import {
  generateConversationId,
  useConversationStore
} from '@/core/hermes/conversationStore'
import { ConversationList } from './ConversationList'
import { KnightChat } from './KnightChat'
import './knight.css'

const SUGGESTIONS = [
  'Add the latest Travis Scott album',
  'Make me a chill rai playlist',
  'Add Blinding Lights by The Weeknd',
  'What did I add this week?'
]

export function KnightView() {
  const isConfigured = useHermesSettings((s) => s.isConfigured)
  const isSettingsLoaded = useHermesSettings((s) => s.isLoaded)
  const conversations = useConversationStore((s) => s.conversations)
  const knightDraft = useUI((s) => s.knightDraft)

  const [selectedChatId, setSelectedChatId] = useState<string | null>(null)
  const [initialDraft, setInitialDraft] = useState<string | undefined>(undefined)
  const [isNarrow, setIsNarrow] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 900 : false
  )

  // Track window resize
  useEffect(() => {
    const handleResize = () => {
      setIsNarrow(window.innerWidth < 900)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Consume ui.knightDraft
  useEffect(() => {
    if (knightDraft) {
      const draft = knightDraft
      useUI.setState({ knightDraft: undefined })
      const newId = generateConversationId()
      setSelectedChatId(newId)
      setInitialDraft(draft)
    }
  }, [knightDraft])

  // Select first conversation if none selected and not narrow
  useEffect(() => {
    if (!isNarrow && !selectedChatId && conversations.length > 0) {
      setSelectedChatId(conversations[0].id)
    }
  }, [conversations, isNarrow, selectedChatId])

  const handleStartNewChat = (draft?: string) => {
    const newId = generateConversationId()
    setSelectedChatId(newId)
    setInitialDraft(draft)
  }

  // 1. Unconfigured State
  if (isSettingsLoaded && !isConfigured) {
    return (
      <Page>
        <div className="knight-root">
          <div className="knight-empty-center">
            <Sparkles size={48} className="knight-empty-icon" />
            <h2 className="knight-empty-title">Ask Knight</h2>
            <p className="knight-empty-desc">
              Ask for any song, album or playlist — Knight adds it to your library.
            </p>
            <button
              type="button"
              className="glass-button prominent"
              onClick={() => router.push({ kind: 'settingsPage', page: 'knight' })}
              style={{ height: 44, padding: '0 24px', fontSize: 16 }}
            >
              Connect Hermes
            </button>
          </div>
        </div>
      </Page>
    )
  }

  // 2. Narrow screen (< 900px): List OR Chat
  if (isNarrow) {
    return (
      <Page>
        <div className="knight-root">
          {selectedChatId ? (
            <KnightChat
              conversationId={selectedChatId}
              initialDraft={initialDraft}
              onBack={() => {
                setSelectedChatId(null)
                setInitialDraft(undefined)
              }}
              onNewChat={() => handleStartNewChat()}
              showBackButton={true}
            />
          ) : (
            <ConversationList
              selectedId={selectedChatId}
              onSelect={(id) => {
                setSelectedChatId(id)
                setInitialDraft(undefined)
              }}
              onNewChat={() => handleStartNewChat()}
              isMobileFull={true}
            />
          )}
        </div>
      </Page>
    )
  }

  // 3. Desktop Two-Column Layout
  return (
    <Page>
      <div className="knight-root">
        <ConversationList
          selectedId={selectedChatId}
          onSelect={(id) => {
            setSelectedChatId(id)
            setInitialDraft(undefined)
          }}
          onNewChat={() => handleStartNewChat()}
        />

        {selectedChatId ? (
          <KnightChat
            key={selectedChatId}
            conversationId={selectedChatId}
            initialDraft={initialDraft}
            onNewChat={() => handleStartNewChat()}
          />
        ) : (
          <div className="knight-main">
            <div className="knight-empty-center">
              <Sparkles size={48} className="knight-empty-icon" />
              <h2 className="knight-empty-title">Ask Knight</h2>
              <p className="knight-empty-desc">
                Ask for any song, album or playlist — Knight adds it to your library.
              </p>

              <div className="knight-suggestions-grid">
                {SUGGESTIONS.map((suggestion, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="knight-chip-btn"
                    onClick={() => handleStartNewChat(suggestion)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Sparkle size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      <span style={{ textAlign: 'left' }}>{suggestion}</span>
                    </div>
                    <ArrowUpRight size={14} style={{ color: 'var(--label-3)', flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Page>
  )
}
