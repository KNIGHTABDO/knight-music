import { create } from 'zustand'
import { log } from '@/core/support/log'
import type { AddedTrack } from './knightAddedParser'

export type MessageRole = 'user' | 'assistant'

export interface ToolStep {
  id: string
  name: string
  argumentsJSON: string
  label: string
  systemImage?: string
  isRunning: boolean
}

export interface KnightMessage {
  id: string // UUID
  role: MessageRole
  text: string // Cleaned text (knight-added stripped)
  toolSteps: ToolStep[]
  addedTracks: AddedTrack[]
  matchedSongIds: string[] // Subsonic song IDs found by ArrivalWatcher
  date: string // ISO 8601
  runId?: string // Server run ID
  status?: 'running' | 'completed' | 'stopped' | 'failed'
}

export interface KnightConversation {
  id: string // "km-<uuid>"
  title: string // Initially first 40 chars of user's first prompt
  updatedAt: string // ISO 8601
  messages: KnightMessage[]
}

export function generateConversationId(): string {
  return `km-${crypto.randomUUID().toLowerCase()}`
}

export interface ConversationStoreState {
  conversations: KnightConversation[]
  isLoaded: boolean
  loadAll: () => Promise<void>
  save: (conversation: KnightConversation) => Promise<void>
  rename: (conversationId: string, title: string) => Promise<void>
  delete: (conversationId: string) => Promise<void>
  deleteMany: (conversationIds: string[]) => Promise<void>
  deleteAll: () => Promise<void>
  deleteMessage: (conversationId: string, messageId: string) => Promise<void>
  getConversation: (id: string) => KnightConversation | undefined
}

function sortByUpdatedAt(a: KnightConversation, b: KnightConversation): number {
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
}

export const useConversationStore = create<ConversationStoreState>((set, get) => ({
  conversations: [],
  isLoaded: false,

  loadAll: async () => {
    try {
      const fileList = await window.km.files.list('knight')
      if (!Array.isArray(fileList) || fileList.length === 0) {
        set({ conversations: [], isLoaded: true })
        return
      }

      const loaded: KnightConversation[] = []
      for (const item of fileList) {
        const p = item.path
        if (!p.endsWith('.json')) continue

        const rel = p.startsWith('knight/') ? p : `knight/${p}`
        const text = await window.km.files.readText(rel)
        if (!text) continue

        try {
          const convo = JSON.parse(text) as KnightConversation
          if (convo && convo.id && Array.isArray(convo.messages)) {
            loaded.push(convo)
          }
        } catch (e) {
          log.error(`Failed to parse conversation file ${rel}: ${String(e)}`, 'hermes')
        }
      }

      loaded.sort(sortByUpdatedAt)
      set({ conversations: loaded, isLoaded: true })
    } catch (err) {
      log.error(`Failed to load Knight conversations: ${String(err)}`, 'hermes')
      set({ isLoaded: true })
    }
  },

  save: async (conversation: KnightConversation) => {
    const current = get().conversations
    const existingIndex = current.findIndex((c) => c.id === conversation.id)
    let updated: KnightConversation[]

    if (existingIndex >= 0) {
      updated = [...current]
      updated[existingIndex] = conversation
    } else {
      updated = [conversation, ...current]
    }
    updated.sort(sortByUpdatedAt)
    set({ conversations: updated })

    try {
      const rel = `knight/${conversation.id}.json`
      await window.km.files.writeText(rel, JSON.stringify(conversation, null, 2))
    } catch (err) {
      log.error(`Failed to persist conversation ${conversation.id}: ${String(err)}`, 'hermes')
    }
  },

  rename: async (conversationId: string, title: string) => {
    const convo = get().conversations.find((c) => c.id === conversationId)
    if (!convo) return
    const updated = { ...convo, title, updatedAt: new Date().toISOString() }
    await get().save(updated)
  },

  delete: async (conversationId: string) => {
    const filtered = get().conversations.filter((c) => c.id !== conversationId)
    set({ conversations: filtered })
    try {
      await window.km.files.remove(`knight/${conversationId}.json`)
    } catch (err) {
      log.error(`Failed to delete conversation file ${conversationId}: ${String(err)}`, 'hermes')
    }
  },

  deleteMany: async (conversationIds: string[]) => {
    const idSet = new Set(conversationIds)
    const filtered = get().conversations.filter((c) => !idSet.has(c.id))
    set({ conversations: filtered })

    for (const id of conversationIds) {
      try {
        await window.km.files.remove(`knight/${id}.json`)
      } catch (err) {
        log.error(`Failed to delete conversation file ${id}: ${String(err)}`, 'hermes')
      }
    }
  },

  deleteAll: async () => {
    set({ conversations: [] })
    try {
      const fileList = await window.km.files.list('knight')
      if (Array.isArray(fileList)) {
        for (const item of fileList) {
          if (item.path.endsWith('.json')) {
            const rel = item.path.startsWith('knight/') ? item.path : `knight/${item.path}`
            await window.km.files.remove(rel)
          }
        }
      }
    } catch (err) {
      log.error(`Failed to delete all conversations: ${String(err)}`, 'hermes')
    }
  },

  deleteMessage: async (conversationId: string, messageId: string) => {
    const convo = get().conversations.find((c) => c.id === conversationId)
    if (!convo) return
    const updatedMessages = convo.messages.filter((m) => m.id !== messageId)
    const updated = {
      ...convo,
      messages: updatedMessages,
      updatedAt: new Date().toISOString()
    }
    await get().save(updated)
  },

  getConversation: (id: string) => {
    return get().conversations.find((c) => c.id === id)
  }
}))

// Initial load
void useConversationStore.getState().loadAll()
