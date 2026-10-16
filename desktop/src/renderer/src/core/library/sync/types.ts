export const HOME_KINDS = ['newest', 'recent', 'frequent', 'random', 'starred'] as const
export type HomeKind = (typeof HOME_KINDS)[number]

export const SyncKey = {
  lastScan: 'lastScan',
  lastLibrarySync: 'lastLibrarySync',
  lastFullLibrarySync: 'lastFullLibrarySync',
  lastSyncAt: 'lastSyncAt'
} as const

export interface SyncStatusState {
  isSyncing: boolean
  isInitial: boolean
  isInitialSync?: boolean
  phase: string
  fraction: number
  lastError?: string
  lastCompletedAt?: number
  lastSyncAt?: number
}
