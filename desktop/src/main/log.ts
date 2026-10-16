import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

let file: string | undefined

function write(level: string, category: string, message: string): void {
  const line = `${new Date().toISOString()} ${level} [${category}] ${message}`
  if (level === 'ERROR') console.error(line)
  else console.log(line)
  try {
    if (!file) {
      const dir = join(app.getPath('userData'), 'logs')
      mkdirSync(dir, { recursive: true })
      file = join(dir, 'knight-music.log')
    }
    appendFileSync(file, line + '\n')
  } catch {
    // Logging must never take the app down; the console line above already went out.
  }
}

export const log = {
  info: (message: string, category = 'main') => write('INFO', category, message),
  error: (message: string, category = 'main') => write('ERROR', category, message),
  write
}
