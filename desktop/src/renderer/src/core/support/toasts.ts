import { create } from 'zustand'

export interface Toast {
  id: number
  message: string
  kind: 'error' | 'info'
}

let nextId = 1

/** Errors surface to the user (never swallowed), mirroring the iOS banner. */
export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }))

export function toast(message: string, kind: Toast['kind'] = 'info'): void {
  const id = nextId++
  useToasts.setState((s) => ({ toasts: [...s.toasts.filter((t) => t.message !== message), { id, message, kind }] }))
  setTimeout(() => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 6000 : 3500)
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
