import { create } from 'zustand'
import { log } from '@/core/support/log'

export const DEFAULT_HERMES_BASE_URL = 'https://desktop-1rsqaqq.tail7d75d9.ts.net:8643'
const BASE_URL_STORAGE_KEY = 'hermes_base_url'
const API_KEY_SECRET_KEY = 'hermes_api_key'

export interface HermesSettingsState {
  baseURL: string
  apiKey: string
  hasKey: boolean
  isConfigured: boolean
  isLoaded: boolean
  load: () => Promise<void>
  save: (url: string, key?: string) => Promise<void>
  resetURL: () => Promise<void>
}

function checkConfigured(url: string, key: string): boolean {
  const cleanUrl = url.trim()
  const cleanKey = key.trim()
  return cleanUrl.length > 0 && cleanKey.length > 0
}

export const useHermesSettings = create<HermesSettingsState>((set, get) => ({
  baseURL: localStorage.getItem(BASE_URL_STORAGE_KEY) || DEFAULT_HERMES_BASE_URL,
  apiKey: '',
  hasKey: false,
  isConfigured: false,
  isLoaded: false,

  load: async () => {
    try {
      const savedURL = localStorage.getItem(BASE_URL_STORAGE_KEY) || DEFAULT_HERMES_BASE_URL
      const key = (await window.km.secrets.get(API_KEY_SECRET_KEY)) ?? ''
      const hasKey = key.trim().length > 0
      const isConfigured = checkConfigured(savedURL, key)

      set({
        baseURL: savedURL,
        apiKey: key,
        hasKey,
        isConfigured,
        isLoaded: true
      })
    } catch (err) {
      log.error(`Failed to load Hermes settings: ${String(err)}`, 'hermes')
      set({ isLoaded: true })
    }
  },

  save: async (url: string, key?: string) => {
    try {
      const trimmedURL = url.trim() || DEFAULT_HERMES_BASE_URL
      localStorage.setItem(BASE_URL_STORAGE_KEY, trimmedURL)

      let currentKey = get().apiKey
      if (key !== undefined) {
        const trimmedKey = key.trim()
        if (trimmedKey.length === 0) {
          await window.km.secrets.set(API_KEY_SECRET_KEY)
          currentKey = ''
        } else {
          await window.km.secrets.set(API_KEY_SECRET_KEY, trimmedKey)
          currentKey = trimmedKey
        }
      }

      const hasKey = currentKey.trim().length > 0
      const isConfigured = checkConfigured(trimmedURL, currentKey)

      set({
        baseURL: trimmedURL,
        apiKey: currentKey,
        hasKey,
        isConfigured
      })
    } catch (err) {
      log.error(`Failed to save Hermes settings: ${String(err)}`, 'hermes')
      throw err
    }
  },

  resetURL: async () => {
    try {
      localStorage.setItem(BASE_URL_STORAGE_KEY, DEFAULT_HERMES_BASE_URL)
      const currentKey = get().apiKey
      const hasKey = currentKey.trim().length > 0
      const isConfigured = checkConfigured(DEFAULT_HERMES_BASE_URL, currentKey)

      set({
        baseURL: DEFAULT_HERMES_BASE_URL,
        hasKey,
        isConfigured
      })
    } catch (err) {
      log.error(`Failed to reset Hermes URL: ${String(err)}`, 'hermes')
    }
  }
}))

// Initial load
void useHermesSettings.getState().load()
