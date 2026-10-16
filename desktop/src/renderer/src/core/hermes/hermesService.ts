import { create } from 'zustand'
import { log } from '@/core/support/log'
import { toast } from '@/core/support/toasts'
import { arrivalWatcher } from './arrivalWatcher'
import {
  type KnightConversation,
  type KnightMessage,
  type ToolStep,
  useConversationStore
} from './conversationStore'
import { hermesClient } from './hermesClient'
import { parseKnightAdded } from './knightAddedParser'
import { toolStepLabel } from './toolStepLabel'

export interface HermesLiveState {
  activeConversationId: string | null
  isRunning: boolean
  currentStreamingText: string
  activeToolSteps: ToolStep[]
  activeRunId: string | null
}

export const useHermesLive = create<HermesLiveState>(() => ({
  activeConversationId: null,
  isRunning: false,
  currentStreamingText: '',
  activeToolSteps: [],
  activeRunId: null
}))

class HermesService {
  private abortController: AbortController | null = null
  private throttledSaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastSaveTime = 0
  private isRecovering = false

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        void this.recoverRunningMessages()
      })
    }
  }

  /**
   * Stops active streaming run, calls server stopRun, marks message as stopped.
   */
  async stop(): Promise<void> {
    const live = useHermesLive.getState()
    if (!live.isRunning) return

    const runIdToStop = live.activeRunId
    const conversationId = live.activeConversationId
    const currentText = live.currentStreamingText
    const currentSteps = live.activeToolSteps

    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }

    if (this.throttledSaveTimer) {
      clearTimeout(this.throttledSaveTimer)
      this.throttledSaveTimer = null
    }

    if (conversationId) {
      const store = useConversationStore.getState()
      const convo = store.getConversation(conversationId)
      if (convo) {
        let finalText = currentText
        if (!finalText.trim()) {
          finalText = 'Stopped.'
        } else {
          finalText = `${finalText.trim()}\n\n*(Stopped)*`
        }

        const finalSteps = currentSteps.map((s) => ({ ...s, isRunning: false }))

        let msgIdx = -1
        if (runIdToStop) {
          msgIdx = convo.messages.findIndex((m) => m.runId === runIdToStop)
        }
        if (msgIdx === -1) {
          msgIdx = convo.messages.findLastIndex((m) => m.role === 'assistant')
        }

        const updatedMessages = [...convo.messages]
        if (msgIdx >= 0) {
          updatedMessages[msgIdx] = {
            ...updatedMessages[msgIdx],
            text: finalText,
            toolSteps: finalSteps,
            status: 'stopped'
          }
        }

        await store.save({
          ...convo,
          messages: updatedMessages,
          updatedAt: new Date().toISOString()
        })
      }
    }

    if (runIdToStop) {
      void hermesClient.stopRun(runIdToStop)
    }

    useHermesLive.setState({
      activeConversationId: null,
      isRunning: false,
      currentStreamingText: '',
      activeToolSteps: [],
      activeRunId: null
    })
  }

  /**
   * Sends user message and starts Hermes streaming.
   */
  async send(conversationId: string, text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) return

    const store = useConversationStore.getState()
    let conversation = store.getConversation(conversationId)
    if (!conversation) {
      conversation = {
        id: conversationId,
        title: trimmed.slice(0, 40),
        updatedAt: new Date().toISOString(),
        messages: []
      }
    }

    const userMessage: KnightMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text: trimmed,
      toolSteps: [],
      addedTracks: [],
      matchedSongIds: [],
      date: new Date().toISOString()
    }

    const assistantMessageId = crypto.randomUUID()
    const assistantMessage: KnightMessage = {
      id: assistantMessageId,
      role: 'assistant',
      text: '',
      toolSteps: [],
      addedTracks: [],
      matchedSongIds: [],
      date: new Date().toISOString(),
      status: 'running'
    }

    const updatedConvo: KnightConversation = {
      ...conversation,
      messages: [...conversation.messages, userMessage, assistantMessage],
      updatedAt: new Date().toISOString()
    }
    await store.save(updatedConvo)

    // Reset live state
    if (this.abortController) {
      this.abortController.abort()
    }
    this.abortController = new AbortController()
    const signal = this.abortController.signal

    useHermesLive.setState({
      activeConversationId: conversationId,
      isRunning: true,
      currentStreamingText: '',
      activeToolSteps: [],
      activeRunId: null
    })

    try {
      const runId = await hermesClient.startRun(trimmed, conversationId)
      useHermesLive.setState({ activeRunId: runId })

      // Update message runId in store
      const c = store.getConversation(conversationId)
      if (c) {
        const idx = c.messages.findIndex((m) => m.id === assistantMessageId)
        if (idx >= 0) {
          const msgs = [...c.messages]
          msgs[idx] = { ...msgs[idx], runId }
          await store.save({ ...c, messages: msgs })
        }
      }

      await this.consumeEvents(runId, conversationId, assistantMessageId, signal)
    } catch (err: unknown) {
      if (signal.aborted) return
      const errMessage = err instanceof Error ? err.message : String(err)
      log.error(`Hermes send failed: ${errMessage}`, 'hermes')
      toast(`Hermes error: ${errMessage}`, 'error')

      const c = store.getConversation(conversationId)
      if (c) {
        const idx = c.messages.findIndex((m) => m.id === assistantMessageId)
        if (idx >= 0) {
          const msgs = [...c.messages]
          msgs[idx] = {
            ...msgs[idx],
            text: `Error: ${errMessage}`,
            status: 'failed',
            toolSteps: useHermesLive.getState().activeToolSteps.map((s) => ({ ...s, isRunning: false }))
          }
          await store.save({ ...c, messages: msgs, updatedAt: new Date().toISOString() })
        }
      }

      useHermesLive.setState({
        activeConversationId: null,
        isRunning: false,
        currentStreamingText: '',
        activeToolSteps: [],
        activeRunId: null
      })
    }
  }

  private async consumeEvents(
    runId: string,
    conversationId: string,
    messageId: string,
    signal: AbortSignal
  ): Promise<void> {
    let accumulatedText = ''
    let toolSteps: ToolStep[] = []
    let finalCompletedText: string | null = null

    const flushStore = async () => {
      const store = useConversationStore.getState()
      const c = store.getConversation(conversationId)
      if (!c) return
      const idx = c.messages.findIndex((m) => m.id === messageId)
      if (idx === -1) return

      const msgs = [...c.messages]
      msgs[idx] = {
        ...msgs[idx],
        text: accumulatedText,
        toolSteps: [...toolSteps]
      }
      await store.save({ ...c, messages: msgs })
      this.lastSaveTime = Date.now()
    }

    const scheduleThrottledSave = () => {
      const now = Date.now()
      // Throttle to at most 10 writes per second (100ms)
      if (now - this.lastSaveTime >= 100) {
        if (this.throttledSaveTimer) {
          clearTimeout(this.throttledSaveTimer)
          this.throttledSaveTimer = null
        }
        void flushStore()
      } else if (!this.throttledSaveTimer) {
        const delay = 100 - (now - this.lastSaveTime)
        this.throttledSaveTimer = setTimeout(() => {
          this.throttledSaveTimer = null
          void flushStore()
        }, delay)
      }
    }

    try {
      for await (const event of hermesClient.streamEvents(runId, signal)) {
        if (signal.aborted) break

        switch (event.type) {
          case 'textDelta': {
            accumulatedText += event.text
            useHermesLive.setState({ currentStreamingText: accumulatedText })
            scheduleThrottledSave()
            break
          }

          case 'toolStarted': {
            const info = toolStepLabel(event.name, event.argumentsJSON)
            const step: ToolStep = {
              id: event.id,
              name: event.name,
              argumentsJSON: event.argumentsJSON,
              label: info.label,
              isRunning: true
            }
            const existingIdx = toolSteps.findIndex((s) => s.id === event.id)
            if (existingIdx >= 0) {
              toolSteps[existingIdx] = step
            } else {
              toolSteps = [...toolSteps, step]
            }
            useHermesLive.setState({ activeToolSteps: [...toolSteps] })
            await flushStore()
            break
          }

          case 'toolFinished': {
            toolSteps = toolSteps.map((s) => (s.id === event.id ? { ...s, isRunning: false } : s))
            useHermesLive.setState({ activeToolSteps: [...toolSteps] })
            await flushStore()
            break
          }

          case 'completed': {
            finalCompletedText = event.fullText
            break
          }

          case 'failed': {
            if (!accumulatedText.trim()) {
              accumulatedText = `Error: ${event.error}`
            } else {
              accumulatedText += `\n\n*(Error: ${event.error})*`
            }
            useHermesLive.setState({ currentStreamingText: accumulatedText })
            toast(`Hermes error: ${event.error}`, 'error')
            break
          }
        }
      }

      if (this.throttledSaveTimer) {
        clearTimeout(this.throttledSaveTimer)
        this.throttledSaveTimer = null
      }

      // Finish run
      const rawText = finalCompletedText ?? accumulatedText
      await this.handleRunCompleted(conversationId, messageId, rawText, toolSteps)
    } catch (err: unknown) {
      if (signal.aborted) return
      const errMessage = err instanceof Error ? err.message : String(err)
      log.error(`Hermes stream error: ${errMessage}`, 'hermes')
      toast(`Hermes stream error: ${errMessage}`, 'error')

      const store = useConversationStore.getState()
      const c = store.getConversation(conversationId)
      if (c) {
        const idx = c.messages.findIndex((m) => m.id === messageId)
        if (idx >= 0) {
          const msgs = [...c.messages]
          msgs[idx] = {
            ...msgs[idx],
            text: accumulatedText ? `${accumulatedText}\n\n*(Error: ${errMessage})*` : `Error: ${errMessage}`,
            status: 'failed',
            toolSteps: toolSteps.map((s) => ({ ...s, isRunning: false }))
          }
          await store.save({ ...c, messages: msgs, updatedAt: new Date().toISOString() })
        }
      }
    } finally {
      if (useHermesLive.getState().activeConversationId === conversationId) {
        useHermesLive.setState({
          activeConversationId: null,
          isRunning: false,
          currentStreamingText: '',
          activeToolSteps: [],
          activeRunId: null
        })
      }
    }
  }

  private async handleRunCompleted(
    conversationId: string,
    messageId: string,
    rawText: string,
    steps: ToolStep[]
  ): Promise<void> {
    const parsed = parseKnightAdded(rawText)
    const finalSteps = steps.map((s) => ({ ...s, isRunning: false }))

    const store = useConversationStore.getState()
    const convo = store.getConversation(conversationId)
    if (convo) {
      const idx = convo.messages.findIndex((m) => m.id === messageId)
      if (idx >= 0) {
        const msgs = [...convo.messages]
        msgs[idx] = {
          ...msgs[idx],
          text: parsed.cleanedText,
          toolSteps: finalSteps,
          addedTracks: parsed.addedTracks,
          status: 'completed'
        }
        await store.save({
          ...convo,
          messages: msgs,
          updatedAt: new Date().toISOString()
        })
      }
    }

    useHermesLive.setState({
      activeConversationId: null,
      isRunning: false,
      currentStreamingText: '',
      activeToolSteps: [],
      activeRunId: null
    })

    if (parsed.addedTracks.length > 0) {
      arrivalWatcher.watch(conversationId, messageId, parsed.addedTracks)
    }
  }

  /**
   * Recovery: checks any assistant message still 'running' with a runId.
   */
  async recoverRunningMessages(): Promise<void> {
    if (this.isRecovering) return
    this.isRecovering = true

    try {
      const store = useConversationStore.getState()
      if (!store.isLoaded) {
        await store.loadAll()
      }

      interface Target {
        conversationId: string
        messageId: string
        runId: string
        existingText: string
        existingSteps: ToolStep[]
      }

      const targets: Target[] = []
      for (const c of store.conversations) {
        for (const m of c.messages) {
          if (m.status === 'running' && m.runId) {
            targets.push({
              conversationId: c.id,
              messageId: m.id,
              runId: m.runId,
              existingText: m.text,
              existingSteps: m.toolSteps
            })
          }
        }
      }

      if (targets.length === 0) return

      for (const target of targets) {
        const live = useHermesLive.getState()
        if (live.isRunning && live.activeRunId === target.runId) {
          continue
        }

        try {
          const status = await hermesClient.runStatus(target.runId)
          if (status.isCompleted) {
            const finalText = status.output ?? target.existingText
            await this.handleRunCompleted(
              target.conversationId,
              target.messageId,
              finalText,
              target.existingSteps
            )
          } else if (status.status === 'failed') {
            const c = store.getConversation(target.conversationId)
            if (c) {
              const idx = c.messages.findIndex((m) => m.id === target.messageId)
              if (idx >= 0) {
                const msgs = [...c.messages]
                msgs[idx] = {
                  ...msgs[idx],
                  status: 'failed',
                  text: status.output ?? (target.existingText || 'Run failed'),
                  toolSteps: target.existingSteps.map((s) => ({ ...s, isRunning: false }))
                }
                await store.save({ ...c, messages: msgs })
              }
            }
          } else {
            // Re-attach to stream events
            this.abortController = new AbortController()
            const signal = this.abortController.signal

            useHermesLive.setState({
              activeConversationId: target.conversationId,
              isRunning: true,
              currentStreamingText: target.existingText,
              activeToolSteps: target.existingSteps,
              activeRunId: target.runId
            })

            void this.consumeEvents(
              target.runId,
              target.conversationId,
              target.messageId,
              signal
            )
            // Re-attach to at most one run at a time
            break
          }
        } catch (err) {
          log.info(`Hermes: Failed to check run status for ${target.runId}: ${String(err)}`, 'hermes')
        }
      }
    } finally {
      this.isRecovering = false
    }
  }
}

export const hermesService = new HermesService()

// Recover running messages on startup
void hermesService.recoverRunningMessages()
