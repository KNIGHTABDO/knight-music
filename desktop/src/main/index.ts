import { join } from 'node:path'
import { app, BrowserWindow, session, shell } from 'electron'
import { handleFileProtocol, registerFileProtocolScheme } from './files'
import { registerIPC } from './ipc'
import { log } from './log'

app.setName('Knight Music')
registerFileProtocolScheme()
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// Media keys + MPRIS (XFCE panel, lock screen widgets) come from Chromium's MediaSession integration.
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')

function allowCrossOrigin(): void {
  // Navidrome and the artwork API don't always send CORS headers; Web Audio refuses to read
  // cross-origin audio without them (it would output silence), so add them for every response.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = details.responseHeaders ?? {}
    const has = Object.keys(headers).some((k) => k.toLowerCase() === 'access-control-allow-origin')
    if (!has) headers['Access-Control-Allow-Origin'] = ['*']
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
    title: 'Knight Music',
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
