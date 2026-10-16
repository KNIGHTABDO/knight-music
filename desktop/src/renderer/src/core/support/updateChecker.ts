import { create } from 'zustand'
import { log } from './log'
import { errorMessage } from './toasts'

export type UpdateStatus = 'idle' | 'checking' | 'upToDate' | 'available' | 'error'

export interface DesktopRelease {
  version: string
  notes: string
  pageURL: string
  assetURL: string
  assetName: string
}

export interface UpdateCheckerState {
  status: UpdateStatus
  release?: DesktopRelease
  error?: string
  lastChecked?: number
  dismissedVersion?: string
  check: (manual?: boolean) => Promise<void>
  dismissBanner: () => void
}

interface GitHubAsset {
  name: string
  browser_download_url: string
}

interface GitHubRelease {
  tag_name: string
  html_url: string
  body?: string | null
  draft?: boolean
  prerelease?: boolean
  assets: GitHubAsset[]
}

const GITHUB_REPO = 'KNIGHTABDO/knight-music'
const THROTTLE_MS = 6 * 3600 * 1000
const LAST_CHECK_KEY = 'knight_last_update_check'
const DISMISSED_KEY = 'dismissedUpdateVersion'

/** Numeric dotted comparison: "0.4.10" > "0.4.9". */
export function isVersionNewer(candidate: string, current: string): boolean {
  const a = candidate.split('.').map((p) => parseInt(p, 10) || 0)
  const b = current.split('.').map((p) => parseInt(p, 10) || 0)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

function getDismissedVersion(): string | undefined {
  try {
    return localStorage.getItem(DISMISSED_KEY) || undefined
  } catch {
    return undefined
  }
}

export const useUpdateChecker = create<UpdateCheckerState>((set, get) => ({
  status: 'idle',
  release: undefined,
  error: undefined,
  lastChecked: undefined,
  dismissedVersion: getDismissedVersion(),

  dismissBanner: () => {
    const rel = get().release
    if (!rel) return
    try {
      localStorage.setItem(DISMISSED_KEY, rel.version)
    } catch {
      // ignore storage failure
    }
    set({ dismissedVersion: rel.version })
  },

  check: async (manual = false) => {
    if (get().status === 'checking') return

    if (!manual) {
      try {
        const last = Number(localStorage.getItem(LAST_CHECK_KEY) || 0)
        if (Date.now() - last < THROTTLE_MS) {
          return
        }
      } catch {
        // continue if localStorage read fails
      }
    }

    set({ status: 'checking', error: undefined })

    try {
      const currentVersion = (await window.km?.appVersion?.()) ?? '0.1.0'
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json'
      }

      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`, {
        headers
      })

      if (!res.ok) {
        throw new Error(`GitHub returned HTTP ${res.status}`)
      }

      const releases = (await res.json()) as GitHubRelease[]
      const now = Date.now()
      try {
        localStorage.setItem(LAST_CHECK_KEY, String(now))
      } catch {
        // ignore storage failure
      }

      // Pick newest non-draft release whose tag_name starts with desktop-v and has .AppImage or .deb
      let matchedRelease: GitHubRelease | undefined
      let matchedAsset: GitHubAsset | undefined

      for (const rel of releases) {
        if (rel.draft) continue
        if (!rel.tag_name?.startsWith('desktop-v')) continue

        const asset =
          rel.assets?.find((a) => a.name.toLowerCase().endsWith('.appimage')) ||
          rel.assets?.find((a) => a.name.toLowerCase().endsWith('.deb'))

        if (asset) {
          matchedRelease = rel
          matchedAsset = asset
          break
        }
      }

      if (!matchedRelease || !matchedAsset) {
        set({
          status: 'upToDate',
          release: undefined,
          error: undefined,
          lastChecked: now
        })
        return
      }

      const candidateVersion = matchedRelease.tag_name.replace(/^desktop-v/, '').replace(/^v/, '')
      const isNewer = isVersionNewer(candidateVersion, currentVersion)

      if (isNewer) {
        const releaseInfo: DesktopRelease = {
          version: candidateVersion,
          notes: matchedRelease.body ?? '',
          pageURL: matchedRelease.html_url,
          assetURL: matchedAsset.browser_download_url,
          assetName: matchedAsset.name
        }
        log.info(`Update available: ${candidateVersion} (running ${currentVersion})`, 'update')
        set({
          status: 'available',
          release: releaseInfo,
          error: undefined,
          lastChecked: now
        })
      } else {
        set({
          status: 'upToDate',
          release: undefined,
          error: undefined,
          lastChecked: now
        })
      }
    } catch (e) {
      const msg = errorMessage(e)
      log.error(`Update check failed: ${msg}`, 'update')
      set({
        status: 'error',
        error: msg,
        lastChecked: Date.now()
      })
    }
  }
}))

export const updateChecker = {
  check: (manual = true) => useUpdateChecker.getState().check(manual),
  dismissBanner: () => useUpdateChecker.getState().dismissBanner()
}

// Check once ~10s after startup
if (typeof window !== 'undefined') {
  setTimeout(() => {
    void useUpdateChecker.getState().check(false)
  }, 10_000)
}
