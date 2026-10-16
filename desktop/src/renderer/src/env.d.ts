/// <reference types="vite/client" />
import type { KnightAPI } from '../../preload/index'

declare global {
  interface Window {
    km: KnightAPI
  }
}
