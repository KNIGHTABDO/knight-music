import { useApp } from '@/app/appModel'
import { log } from '../support/log'
import { errorMessage } from '../support/toasts'
import {
  type AutoMixPlan,
  type AutoMixTrackSummary,
  SUPPORTED_PLAN_VERSION
} from './plan'

export interface AutoMixStatus {
  analysisVersion?: number
  planVersion?: number
  tracks?: number
  analysed?: number
  failed?: number
  queued?: number
  working?: boolean
}

interface DiskPlanRecord {
  savedAt: number
  plan: AutoMixPlan
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

export function safeFileComponent(s: string): string {
  return s.replace(/[/\\:]/g, '_')
}

export function autoMixPairKey(from: string, to: string): string {
  return `${safeFileComponent(from)}__${safeFileComponent(to)}`
}

class AutoMixClientManager {
  private memory = new Map<string, AutoMixPlan>()
  private summaries = new Map<string, AutoMixTrackSummary>()
  private inflight = new Map<string, Promise<AutoMixPlan | undefined>>()

  private getClient() {
    return useApp.getState().client
  }

  /**
   * Network first; on failure falls back to memory and 7-day disk cache.
   * Persists only final plans of SUPPORTED_PLAN_VERSION.
   */
  async plan(from: string, to: string): Promise<AutoMixPlan | undefined> {
    const key = autoMixPairKey(from, to)
    const running = this.inflight.get(key)
    if (running) {
      return running
    }

    const task = (async (): Promise<AutoMixPlan | undefined> => {
      try {
        const fetched = await this.fetchPlan(from, to)
        if (fetched) {
          if (fetched.version === SUPPORTED_PLAN_VERSION && fetched.final === true) {
            this.memory.set(key, fetched)
            await this.storeDiskPlan(key, fetched)
          }
          return fetched
        }
      } catch (e) {
        log.error(`AutoMix plan fetch failed for ${from} -> ${to}: ${errorMessage(e)}`, 'automix')
      }

      // Memory cache fallback
      const inMem = this.memory.get(key)
      if (inMem && inMem.version === SUPPORTED_PLAN_VERSION) {
        return inMem
      }

      // Disk cache fallback
      const onDisk = await this.loadDiskPlan(key)
      if (onDisk && onDisk.version === SUPPORTED_PLAN_VERSION) {
        this.memory.set(key, onDisk)
        return onDisk
      }

      return undefined
    })()

    this.inflight.set(key, task)
    try {
      return await task
    } finally {
      this.inflight.delete(key)
    }
  }

  /**
   * Batch prefetch upcoming pairs (<= 50 pairs).
   */
  async plans(pairs: [string, string][]): Promise<AutoMixPlan[]> {
    const client = this.getClient()
    if (!client || pairs.length === 0) return []

    const chunk = pairs.slice(0, 50)
    try {
      const url = client.autoMixURL('plans')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20000)
      let res: Response
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairs: chunk }),
          signal: controller.signal
        })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        log.error(`AutoMix batch plans HTTP ${res.status}`, 'automix')
        return []
      }

      const data: unknown = await res.json()
      if (!data || typeof data !== 'object') return []
      const batch = data as { plans?: unknown[] }
      if (!Array.isArray(batch.plans)) return []

      const result: AutoMixPlan[] = []
      let storedCount = 0

      for (const item of batch.plans) {
        if (!item || typeof item !== 'object') continue
        const p = item as Partial<AutoMixPlan>
        const fromId = p.from
        const toId = p.to
        if (
          p.version === SUPPORTED_PLAN_VERSION &&
          typeof fromId === 'string' &&
          typeof toId === 'string'
        ) {
          const fullPlan = p as AutoMixPlan
          result.push(fullPlan)
          if (fullPlan.final === true) {
            const key = autoMixPairKey(fromId, toId)
            this.memory.set(key, fullPlan)
            void this.storeDiskPlan(key, fullPlan)
            storedCount++
          }
        }
      }

      log.info(`AutoMix prefetched ${storedCount} of ${chunk.length} transitions`, 'automix')
      return result
    } catch (e) {
      log.error(`AutoMix prefetch failed: ${errorMessage(e)}`, 'automix')
      return []
    }
  }

  /**
   * Single track analysis summary for waveforms and transition preview.
   */
  async analysis(songId: string): Promise<AutoMixTrackSummary | undefined> {
    const cached = this.summaries.get(songId)
    if (cached) return cached

    const client = this.getClient()
    if (!client) return undefined

    try {
      const url = client.autoMixURL('analysis/' + encodeURIComponent(songId))
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      let res: Response
      try {
        res = await fetch(url, { signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        log.error(`AutoMix analysis HTTP ${res.status} for ${songId}`, 'automix')
        return undefined
      }

      const data: unknown = await res.json()
      if (!data || typeof data !== 'object') return undefined
      const summary = data as AutoMixTrackSummary
      if (typeof summary.duration !== 'number' || !Array.isArray(summary.bars)) {
        return undefined
      }

      this.summaries.set(songId, summary)
      return summary
    } catch (e) {
      log.error(`AutoMix analysis unavailable for ${songId}: ${errorMessage(e)}`, 'automix')
      return undefined
    }
  }

  /**
   * Beat-match suggestions for tracks that blend smoothly after `from`.
   */
  async matches(from: string, limit = 12): Promise<string[]> {
    const client = this.getClient()
    if (!client) return []

    try {
      const url = client.autoMixURL('matches', [
        ['from', from],
        ['limit', String(limit)]
      ])
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20000)
      let res: Response
      try {
        res = await fetch(url, { signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        log.error(`AutoMix matches HTTP ${res.status}`, 'automix')
        return []
      }

      const data: unknown = await res.json()
      if (!data || typeof data !== 'object') return []
      const reply = data as { matches?: Array<{ id?: unknown }> }
      if (!Array.isArray(reply.matches)) return []

      return reply.matches
        .map((m) => m?.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    } catch (e) {
      log.error(`AutoMix matches unavailable: ${errorMessage(e)}`, 'automix')
      return []
    }
  }

  /**
   * Showcase playlist song IDs (ordered chain of beat-matching songs).
   */
  async showcase(limit = 50): Promise<string[]> {
    const client = this.getClient()
    if (!client) return []

    try {
      const url = client.autoMixURL('showcase', [['limit', String(limit)]])
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 90000)
      let res: Response
      try {
        res = await fetch(url, { signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        log.error(`AutoMix showcase HTTP ${res.status}`, 'automix')
        return []
      }

      const data: unknown = await res.json()
      if (!data || typeof data !== 'object') return []
      const reply = data as { ids?: unknown[] }
      if (!Array.isArray(reply.ids)) return []

      return reply.ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    } catch (e) {
      log.error(`AutoMix showcase unavailable: ${errorMessage(e)}`, 'automix')
      return []
    }
  }

  /**
   * AutoMix service status & progress.
   */
  async status(): Promise<AutoMixStatus | undefined> {
    const client = this.getClient()
    if (!client) return undefined

    try {
      const url = client.autoMixURL('status')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      let res: Response
      try {
        res = await fetch(url, { signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) return undefined
      const data: unknown = await res.json()
      if (!data || typeof data !== 'object') return undefined
      return data as AutoMixStatus
    } catch {
      return undefined
    }
  }

  private async fetchPlan(from: string, to: string): Promise<AutoMixPlan | undefined> {
    const client = this.getClient()
    if (!client) return undefined

    const url = client.autoMixURL('plan', [
      ['from', from],
      ['to', to]
    ])
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    let res: Response
    try {
      res = await fetch(url, { signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }

    if (!res.ok) {
      log.error(`AutoMix plan HTTP ${res.status} for ${from} -> ${to}`, 'automix')
      return undefined
    }

    const data: unknown = await res.json()
    if (!data || typeof data !== 'object') return undefined
    const plan = data as AutoMixPlan
    if (plan.version !== SUPPORTED_PLAN_VERSION) {
      log.error(`AutoMix plan version ${plan.version} not supported (expected ${SUPPORTED_PLAN_VERSION})`, 'automix')
      return undefined
    }

    log.info(`AutoMix ${plan.mode} ${from} -> ${to}: ${plan.reason ?? ''}`, 'automix')
    return plan
  }

  private async loadDiskPlan(key: string): Promise<AutoMixPlan | undefined> {
    try {
      const raw = await window.km.files.readText(`automix/${key}.json`)
      if (!raw) return undefined
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') return undefined
      const record = parsed as DiskPlanRecord
      if (typeof record.savedAt !== 'number' || !record.plan) return undefined

      // 7-day TTL check
      if (Date.now() - record.savedAt > SEVEN_DAYS_MS) {
        return undefined
      }

      return record.plan
    } catch (e) {
      log.error(`Failed to read automix disk cache for ${key}: ${errorMessage(e)}`, 'automix')
      return undefined
    }
  }

  private async storeDiskPlan(key: string, plan: AutoMixPlan): Promise<void> {
    try {
      const record: DiskPlanRecord = {
        savedAt: Date.now(),
        plan
      }
      await window.km.files.writeText(`automix/${key}.json`, JSON.stringify(record))
    } catch (e) {
      log.error(`Failed to write automix disk cache for ${key}: ${errorMessage(e)}`, 'automix')
    }
  }
}

export const autoMixClient = new AutoMixClientManager()
