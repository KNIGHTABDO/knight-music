import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, net, protocol } from 'electron'
import { log } from './log'

/**
 * Per-app file store under userData/files (downloads, stream cache, animated artwork).
 * The renderer addresses files by relative path and plays them through km-file://<path>,
 * which works from the http dev origin and supports range requests (seeking in <audio>/<video>).
 */
const root = () => join(app.getPath('userData'), 'files')

function resolve(rel: string): string {
  const full = normalize(join(root(), rel))
  if (!full.startsWith(root() + sep)) throw new Error(`path escapes file store: ${rel}`)
  return full
}

const active = new Map<string, AbortController>()

export const files = {
  async download(url: string, rel: string, jobId: string, sender: Electron.WebContents): Promise<number> {
    const dest = resolve(rel)
    await mkdir(dirname(dest), { recursive: true })
    const ctrl = new AbortController()
    active.set(jobId, ctrl)
    const tmp = `${dest}.part`
    try {
      const res = await net.fetch(url, { signal: ctrl.signal })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const total = Number(res.headers.get('content-length') ?? 0)
      let received = 0
      let lastSent = 0
      const body = Readable.fromWeb(res.body as never)
      body.on('data', (chunk: Buffer) => {
        received += chunk.length
        const now = Date.now()
        if (now - lastSent > 200 && !sender.isDestroyed()) {
          lastSent = now
          sender.send('files:progress', jobId, received, total)
        }
      })
      await pipeline(body, createWriteStream(tmp))
      await rename(tmp, dest)
      return received
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    } finally {
      active.delete(jobId)
    }
  },
  cancel(jobId: string): void {
    active.get(jobId)?.abort()
  },
  async exists(rel: string): Promise<boolean> {
    try {
      return (await stat(resolve(rel))).isFile()
    } catch {
      return false
    }
  },
  /** Relative paths of every file under a directory (recursive), with sizes. */
  async list(relDir: string): Promise<{ path: string; size: number }[]> {
    const base = resolve(relDir)
    const out: { path: string; size: number }[] = []
    let entries
    try {
      entries = await readdir(base, { recursive: true, withFileTypes: true })
    } catch {
      return out
    }
    for (const e of entries) {
      if (!e.isFile() || e.name.endsWith('.part')) continue
      const full = join(e.parentPath, e.name)
      out.push({ path: full.slice(root().length + 1), size: (await stat(full)).size })
    }
    return out
  },
  async readText(rel: string): Promise<string | undefined> {
    try {
      return await readFile(resolve(rel), 'utf8')
    } catch {
      return undefined // missing file reads as "nothing stored"
    }
  },
  /** Atomic (temp file + rename) so a crash never leaves half-written JSON. */
  async writeText(rel: string, text: string): Promise<void> {
    const dest = resolve(rel)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(`${dest}.tmp`, text, 'utf8')
    await rename(`${dest}.tmp`, dest)
  },
  async remove(rel: string): Promise<void> {
    await rm(resolve(rel), { recursive: true, force: true })
  }
}

export function registerFileProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'km-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

const contentTypes: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.json': 'application/json'
}

// net.fetch('file://') slices Range requests but answers 200 without Content-Range, which makes
// <audio> treat the slice as the whole file and restart on every seek; serve 206 ourselves.
export function handleFileProtocol(): void {
  protocol.handle('km-file', async (req) => {
    try {
      const url = new URL(req.url)
      const path = resolve(join(url.host, decodeURIComponent(url.pathname).replace(/^\/+/, '')))
      const size = (await stat(path)).size
      const headers = new Headers({
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Content-Type': contentTypes[extname(path).toLowerCase()] ?? 'application/octet-stream'
      })
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '')
      if (!range || (range[1] === '' && range[2] === '')) {
        headers.set('Content-Length', String(size))
        return new Response(toWeb(createReadStream(path)), { status: 200, headers })
      }
      let start: number
      let end: number
      if (range[1] === '') {
        start = Math.max(0, size - Number(range[2]))
        end = size - 1
      } else {
        start = Number(range[1])
        end = range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
      }
      if (start >= size || start > end) {
        headers.set('Content-Range', `bytes */${size}`)
        return new Response(null, { status: 416, headers })
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
      headers.set('Content-Length', String(end - start + 1))
      return new Response(toWeb(createReadStream(path, { start, end })), { status: 206, headers })
    } catch (e) {
      log.error(`km-file ${req.url}: ${e}`, 'files')
      return new Response(null, { status: 404 })
    }
  })
}

function toWeb(stream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>
}
