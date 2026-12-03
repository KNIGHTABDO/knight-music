/** Mirrors Log.swift: categories, forwarded to the main process log file (~/.config/Knight Music/logs, old name kept). */
export const log = {
  info(message: string, category = 'app'): void {
    console.info(`[${category}] ${message}`)
    window.km.log('INFO', category, message)
  },
  error(message: string, category = 'app'): void {
    console.warn(`[${category}] ${message}`)
    window.km.log('ERROR', category, message)
  }
}
