import { log } from '@/core/support/log'
import { useHermesSettings } from './hermesSettings'

export class HermesError extends Error {
  statusCode?: number
  constructor(message: string, statusCode?: number) {
    super(message)
    this.name = 'HermesError'
    this.statusCode = statusCode
  }
}

export type HermesEvent =
  | { type: 'textDelta'; text: string }
  | { type: 'toolStarted'; id: string; name: string; argumentsJSON: string }
  | { type: 'toolFinished'; id: string }
  | { type: 'completed'; fullText: string }
  | { type: 'failed'; error: string }

export interface RunStartResponse {
  run_id: string
  status?: string
}

export interface RunStatusResponse {
  status?: string
  completed?: boolean
  output?: string
  isCompleted: boolean
}

export interface HealthResponse {
  status: string
  platform?: string
  version?: string
}

const loggedUnknownEvents = new Set<string>()

export class HermesClient {
  private customBaseURL?: string
  private customApiKey?: string

  constructor(baseURL?: string, apiKey?: string) {
    this.customBaseURL = baseURL
    this.customApiKey = apiKey
  }

  private get baseURL(): string {
    const raw = this.customBaseURL ?? useHermesSettings.getState().baseURL
    return raw.replace(/\/+$/, '')
  }

  private get apiKey(): string {
    return this.customApiKey ?? useHermesSettings.getState().apiKey
  }

  update(baseURL?: string, apiKey?: string): void {
    if (baseURL !== undefined) this.customBaseURL = baseURL
    if (apiKey !== undefined) this.customApiKey = apiKey
  }

  /**
   * Health check endpoint (no auth required).
   * GET /health
   */
  async health(): Promise<HealthResponse> {
    const base = this.baseURL
    if (!base) throw new HermesError('Server URL is not configured')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)

    try {
      const res = await fetch(`${base}/health`, {
        method: 'GET',
        signal: controller.signal
      })
      if (!res.ok) {
        throw new HermesError(`Health check returned status ${res.status}`, res.status)
      }
      return (await res.json()) as HealthResponse
    } catch (err: unknown) {
      if (err instanceof HermesError) throw err
      const msg = err instanceof Error ? err.message : String(err)
      throw new HermesError(`Health check failed: ${msg}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Check authentication by querying /v1/models with the Bearer token.
   * Returns true on success, throws HermesError on failure (with specific "Invalid API key" for 401/403).
   */
  async checkAuth(): Promise<boolean> {
    const base = this.baseURL
    if (!base) throw new HermesError('Server URL is not configured')
    const key = this.apiKey
    if (!key) throw new HermesError('API Key is missing')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)

    try {
      const res = await fetch(`${base}/v1/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${key}`
        },
        signal: controller.signal
      })

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new HermesError('Invalid API key', res.status)
        }
        throw new HermesError(`Authentication check failed with status ${res.status}`, res.status)
      }
      return true
    } catch (err: unknown) {
      if (err instanceof HermesError) throw err
      const msg = err instanceof Error ? err.message : String(err)
      throw new HermesError(`Authentication check failed: ${msg}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Start a durable run.
   * POST /v1/runs
   */
  async startRun(input: string, sessionId: string): Promise<string> {
    const base = this.baseURL
    if (!base) throw new HermesError('Server URL is not configured')
    const key = this.apiKey

    const prefixedInput = input.startsWith('[Knight Music] ') ? input : `[Knight Music] ${input}`

    const payload = {
      model: 'hermes-knight',
      input: prefixedInput,
      session_id: sessionId
    }

    try {
      const res = await fetch(`${base}/v1/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        let errStr = ''
        try {
          errStr = await res.text()
        } catch {
          errStr = `status ${res.status}`
        }
        if (res.status === 401 || res.status === 403) {
          throw new HermesError('Invalid API key', res.status)
        }
        throw new HermesError(`Start run failed (${res.status}): ${errStr}`, res.status)
      }

      const json = (await res.json()) as RunStartResponse
      if (!json.run_id) {
        throw new HermesError('Server response missing run_id')
      }
      return json.run_id
    } catch (err: unknown) {
      if (err instanceof HermesError) throw err
      const msg = err instanceof Error ? err.message : String(err)
      throw new HermesError(`Start run failed: ${msg}`)
    }
  }

  /**
   * Check status of a run.
   * GET /v1/runs/<runId>
   */
  async runStatus(runId: string): Promise<RunStatusResponse> {
    const base = this.baseURL
    if (!base) throw new HermesError('Server URL is not configured')
    const key = this.apiKey

    try {
      const res = await fetch(`${base}/v1/runs/${encodeURIComponent(runId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${key}`
        }
      })

      if (!res.ok) {
        let errStr = ''
        try {
          errStr = await res.text()
        } catch {
          errStr = `status ${res.status}`
        }
        throw new HermesError(`Run status failed (${res.status}): ${errStr}`, res.status)
      }

      const json = (await res.json()) as { status?: string; completed?: boolean; output?: string }
      return {
        status: json.status,
        completed: json.completed,
        output: json.output,
        isCompleted: json.completed === true || json.status === 'completed'
      }
    } catch (err: unknown) {
      if (err instanceof HermesError) throw err
      const msg = err instanceof Error ? err.message : String(err)
      throw new HermesError(`Run status failed: ${msg}`)
    }
  }

  /**
   * Stop an active run on the server.
   * POST /v1/runs/<runId>/stop
   */
  async stopRun(runId: string): Promise<void> {
    const base = this.baseURL
    if (!base) return
    const key = this.apiKey

    try {
      const res = await fetch(`${base}/v1/runs/${encodeURIComponent(runId)}/stop`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`
        }
      })

      if (!res.ok) {
        throw new HermesError(`Stop run failed with status ${res.status}`, res.status)
      }
    } catch (err: unknown) {
      if (err instanceof HermesError) throw err
      const msg = err instanceof Error ? err.message : String(err)
      log.error(`stopRun failed for ${runId}: ${msg}`, 'hermes')
    }
  }

  /**
   * Stream events for a run as an AsyncGenerator.
   * GET /v1/runs/<runId>/events
   */
  async *streamEvents(runId: string, signal?: AbortSignal): AsyncGenerator<HermesEvent, void, void> {
    const base = this.baseURL
    if (!base) throw new HermesError('Server URL is not configured')
    const key = this.apiKey

    let res: Response
    try {
      res = await fetch(`${base}/v1/runs/${encodeURIComponent(runId)}/events`, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${key}`
        },
        signal
      })
    } catch (err: unknown) {
      if (signal?.aborted) return
      const msg = err instanceof Error ? err.message : String(err)
      throw new HermesError(`Failed to connect to events stream: ${msg}`)
    }

    if (!res.ok) {
      throw new HermesError(`Stream events returned status ${res.status}`, res.status)
    }

    if (!res.body) {
      throw new HermesError('Stream response body is null')
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let accumulatedText = ''
    let hasEmittedCompleted = false
    let lastToolId: string | null = null

    try {
      while (true) {
        if (signal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith('data:')) continue

          const chunk = line.slice(5).trim()
          if (chunk === '[DONE]') {
            if (!hasEmittedCompleted) {
              yield { type: 'completed', fullText: accumulatedText }
              hasEmittedCompleted = true
            }
            return
          }
          if (!chunk) continue

          let json: Record<string, unknown>
          try {
            json = JSON.parse(chunk) as Record<string, unknown>
          } catch {
            continue
          }

          const eventType = String(json.event ?? json.type ?? '')

          // Run failure
          if (eventType === 'run.failed' || eventType === 'error') {
            const errObj = json.error as Record<string, unknown> | string | undefined
            const msg =
              (typeof errObj === 'object' && errObj !== null ? String(errObj.message ?? '') : null) ??
              (typeof errObj === 'string' ? errObj : null) ??
              (typeof json.message === 'string' ? json.message : null) ??
              'Run failed'
            yield { type: 'failed', error: msg }
            continue
          }

          if (eventType === 'message.delta') {
            const delta = String(json.delta ?? json.text ?? '')
            if (delta) {
              accumulatedText += delta
              yield { type: 'textDelta', text: delta }
            }
          } else if (eventType === 'reasoning.available') {
            // Ignored per spec
          } else if (eventType === 'run.completed') {
            hasEmittedCompleted = true
            const output = typeof json.output === 'string' ? json.output : accumulatedText
            yield { type: 'completed', fullText: output }
            return
          } else {
            const lower = eventType.toLowerCase()
            const hasToolInType = lower.includes('tool')
            const hasToolFields = json.tool_name !== undefined || json.tool !== undefined

            if (hasToolInType || hasToolFields) {
              const status = String(json.status ?? '').toLowerCase()
              const isFinished =
                lower.includes('finish') ||
                lower.includes('complete') ||
                lower.includes('done') ||
                lower.includes('end') ||
                status === 'completed' ||
                status === 'finished' ||
                status === 'done'

              if (isFinished) {
                const callId = String(
                  json.id ?? json.tool_call_id ?? json.call_id ?? lastToolId ?? ''
                )
                yield { type: 'toolFinished', id: callId }
              } else {
                const callId = String(
                  json.id ?? json.tool_call_id ?? json.call_id ?? crypto.randomUUID()
                )
                lastToolId = callId
                const toolName = String(json.tool_name ?? json.tool ?? json.name ?? 'tool')

                let argsDict: Record<string, unknown> = {}
                if (json.args && typeof json.args === 'object' && !Array.isArray(json.args)) {
                  argsDict = { ...(json.args as Record<string, unknown>) }
                } else if (json.arguments && typeof json.arguments === 'object' && !Array.isArray(json.arguments)) {
                  argsDict = { ...(json.arguments as Record<string, unknown>) }
                }

                if (typeof json.preview === 'string') {
                  argsDict.preview = json.preview
                  if (argsDict.command === undefined) {
                    argsDict.command = json.preview
                  }
                }

                let argsStr = '{}'
                if (Object.keys(argsDict).length > 0) {
                  try {
                    argsStr = JSON.stringify(argsDict)
                  } catch {
                    argsStr = '{}'
                  }
                } else if (typeof json.args === 'string') {
                  argsStr = json.args
                } else if (typeof json.arguments === 'string') {
                  argsStr = json.arguments
                } else if (typeof json.preview === 'string') {
                  argsStr = json.preview
                }

                yield { type: 'toolStarted', id: callId, name: toolName, argumentsJSON: argsStr }
              }
            } else {
              if (eventType && !loggedUnknownEvents.has(eventType)) {
                loggedUnknownEvents.add(eventType)
                log.info(`Hermes unknown event: ${eventType}`, 'hermes')
              }
            }
          }
        }
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // ignore
      }
    }

    if (!hasEmittedCompleted && !signal?.aborted) {
      yield { type: 'completed', fullText: accumulatedText }
    }
  }
}

export const hermesClient = new HermesClient()
