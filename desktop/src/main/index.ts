import { join } from 'node:path'
import { app, BrowserWindow, session, shell } from 'electron'
import { handleFileProtocol, registerFileProtocolScheme } from './files'
import { registerIPC } from './ipc'
import { log } from './log'

app.setName('Orfeo')
// Old name on purpose: keeps the existing library, settings and logs (~/.config/Knight Music) after the Orfeo rename.
app.setPath('userData', join(app.getPath('appData'), 'Knight Music'))
registerFileProtocolScheme()
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// Media keys + MPRIS (XFCE panel, lock screen widgets) come from Chromium's MediaSession integration.
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')

function allowCrossOrigin(): void {
  // Navidrome and the artwork API don't always send CORS headers; Web Audio refuses to read
  // cross-origin audio without them (it would output silence), so add them for every response.
  // Hermes (aiohttp) answers 403 to any request carrying an Origin header and to every OPTIONS
  // preflight, so drop Origin on the way out and answer preflights ourselves.
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders
    if (/^https?:/.test(details.url)) delete headers['Origin']
    callback({ requestHeaders: headers })
  })
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = details.responseHeaders ?? {}
    const has = Object.keys(headers).some((k) => k.toLowerCase() === 'access-control-allow-origin')
    if (!has) headers['Access-Control-Allow-Origin'] = ['*']
    if (details.method === 'OPTIONS' && !has) {
      headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, DELETE, OPTIONS']
      headers['Access-Control-Allow-Headers'] = ['Authorization, Content-Type, Accept, Range']
      callback({ responseHeaders: headers, statusLine: 'HTTP/1.1 200 OK' })
      return
    }
    callback({ responseHeaders: headers })
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 820,
    minHeight: 560,
    show: false,
    backgroundColor: '#000000',
    title: 'Orfeo',
    icon: join(__dirname, '../../build/icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 44 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') log.error(event.message, 'renderer')
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  allowCrossOrigin()
  handleFileProtocol()
  registerIPC()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => app.quit())
