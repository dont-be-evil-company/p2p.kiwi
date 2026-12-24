import { app, shell, BrowserWindow, ipcMain } from 'electron'
import path from 'path'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../build/icons/512x512.png?asset'
import { applyChromiumFlags } from './chromiumFlags'
import { windowStateKeeper, settingsKeeper } from './stateKeeper'
import { ipcMainHandlersInit, sidecarManager } from './ipcMainHandlers'
import { installDisplayMediaHandler } from './screenPicker'
import { isInProductionMode } from './utils'
import { bonjourClient } from './bonjour/client'
import { isBonjourAuthUrl } from './bonjour/urls'
import { kiwiUrlFromArgv } from './kiwiUrl'
import { initUpdater } from './updater'
import { onSettingsSaved } from './settingsBus'
import { createTray } from './tray'
import { createOsNotifications } from './osNotifications'
import { kiwiControl } from './control/server'
import { defaultTrayStatus, isTrayStatus, type TrayStatus } from '../shared/tray'

applyChromiumFlags()

const CUSTOM_PROTOCOL = 'kiwi'
const LEGACY_PROTOCOL = 'bananas'
const HEX_COLOR = /^#[0-9a-f]{6}$/i

const hasSingleInstanceLock = !isInProductionMode() || app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  let MAIN_WINDOW: BrowserWindow | null = null
  let rendererReady = false
  let pendingKiwiUrl: string | null = null
  let minimizeOnClose = false
  let quitting = false
  let trayStatus: TrayStatus = defaultTrayStatus()
  let tray: { refresh: () => void; destroy: () => void } | null = null

  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(CUSTOM_PROTOCOL, process.execPath, [
        path.resolve(process.argv[1]),
      ])
      app.setAsDefaultProtocolClient(LEGACY_PROTOCOL, process.execPath, [
        path.resolve(process.argv[1]),
      ])
    }
  } else {
    app.setAsDefaultProtocolClient(CUSTOM_PROTOCOL)
    app.setAsDefaultProtocolClient(LEGACY_PROTOCOL)
  }

  const showMain = (): void => {
    if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) {
      void createWindow()
      return
    }
    if (MAIN_WINDOW.isMinimized()) MAIN_WINDOW.restore()
    MAIN_WINDOW.show()
    MAIN_WINDOW.focus()
  }

  const notifications = createOsNotifications({ icon, show: showMain })

  const sendTrayAction = (action: 'leave' | 'toggle-microphone' | 'toggle-cursors'): void => {
    if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
    MAIN_WINDOW.webContents.send('tray:action', action)
  }

  const applyTray = (enabled: boolean): void => {
    const wasEnabled = minimizeOnClose
    minimizeOnClose = enabled
    if (enabled) {
      if (!tray) {
        tray = createTray({
          icon,
          show: showMain,
          quit: () => {
            quitting = true
            app.quit()
          },
          action: sendTrayAction,
          status: () => trayStatus,
        })
      }
      return
    }
    tray?.destroy()
    tray = null
    if (wasEnabled && MAIN_WINDOW && !MAIN_WINDOW.isDestroyed() && !MAIN_WINDOW.isVisible())
      showMain()
  }

  const deliverKiwiUrl = (url: string): void => {
    bonjourClient.pinInviteCoordinator(url)
    if (!rendererReady || !MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) {
      pendingKiwiUrl = url
      return
    }
    if (isBonjourAuthUrl(url)) {
      void bonjourClient.handleAuthUrl(url)
      return
    }
    MAIN_WINDOW.webContents.send('openKiwiURL', url)
  }

  const flushPendingKiwiUrl = (): void => {
    rendererReady = true
    if (!pendingKiwiUrl) return
    const url = pendingKiwiUrl
    pendingKiwiUrl = null
    deliverKiwiUrl(url)
  }

  app.on('second-instance', (_, commandLine) => {
    if (MAIN_WINDOW && !MAIN_WINDOW.isDestroyed()) showMain()
    const url = kiwiUrlFromArgv(commandLine)
    if (url) deliverKiwiUrl(url)
  })

  app.on('open-url', (evt, url: string) => {
    evt.preventDefault()
    deliverKiwiUrl(url)
  })

  const windowState = (): { maximized: boolean; closable: boolean } => ({
    maximized: Boolean(MAIN_WINDOW && !MAIN_WINDOW.isDestroyed() && MAIN_WINDOW.isMaximized()),
    closable: quitting || !trayStatus.inCall,
  })

  const sendWindowState = (): void => {
    if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
    MAIN_WINDOW.webContents.send('window:state', windowState())
  }

  const applyClosable = (): void => {
    if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
    MAIN_WINDOW.setClosable(quitting || !trayStatus.inCall)
    sendWindowState()
  }

  app.on('before-quit', () => {
    quitting = true
    applyClosable()
    bonjourClient.cancelLogin()
  })

  async function createWindow(): Promise<void> {
    const mainWindowState = await windowStateKeeper('main')
    rendererReady = false
    const colors = { color: '#1d232a', symbolColor: '#a6adbb' }

    const win = new BrowserWindow({
      width: mainWindowState.width,
      height: mainWindowState.height,
      minWidth: 400,
      minHeight: 200,
      minimizable: false,
      maximizable: true,
      closable: !trayStatus.inCall,
      x: mainWindowState.x,
      y: mainWindowState.y,
      show: false,
      autoHideMenuBar: true,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      backgroundColor: colors.color,
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 13 } } : {}),
      ...(process.platform === 'linux' ? { icon } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: true,
        backgroundThrottling: false,
      },
    })
    win.webContents.setBackgroundThrottling(false)
    MAIN_WINDOW = win
    applyClosable()

    mainWindowState.track(win)

    installDisplayMediaHandler(() => win)

    win.webContents.on('did-finish-load', () => {
      flushPendingKiwiUrl()
      sendWindowState()
    })

    win.on('ready-to-show', () => {
      win.show()
    })

    win.on('minimize', () => {
      if (!win.isDestroyed()) win.restore()
    })

    win.on('maximize', sendWindowState)
    win.on('unmaximize', sendWindowState)

    win.on('close', (event) => {
      if (!quitting && trayStatus.inCall) {
        event.preventDefault()
        return
      }
      if (!quitting && minimizeOnClose) {
        event.preventDefault()
        win.hide()
        return
      }
      for (const other of BrowserWindow.getAllWindows()) {
        if (other !== win) other.close()
      }
    })

    win.webContents.setWindowOpenHandler((details) => {
      shell.openExternal(details.url)
      return { action: 'deny' }
    })

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'))
    }

    if (mainWindowState.isMaximized) {
      MAIN_WINDOW.maximize()
    }
  }

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('kiwi.p2p.desktop')

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    ipcMainHandlersInit()
    ipcMain.on('tray:status', (_event, status) => {
      if (!isTrayStatus(status)) return
      trayStatus = status
      tray?.refresh()
      applyClosable()
    })
    ipcMain.handle(
      'setTitleBarColors',
      (_, colors: { color?: unknown; symbolColor?: unknown }): void => {
        if (process.platform === 'darwin' || !MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
        const color = typeof colors?.color === 'string' ? colors.color : ''
        const symbolColor = typeof colors?.symbolColor === 'string' ? colors.symbolColor : ''
        if (!HEX_COLOR.test(color) || !HEX_COLOR.test(symbolColor)) return
      },
    )
    ipcMain.handle('window:getState', () => windowState())
    ipcMain.handle('window:toggleMaximize', () => {
      if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
      if (MAIN_WINDOW.isMaximized()) MAIN_WINDOW.unmaximize()
      else MAIN_WINDOW.maximize()
    })
    ipcMain.handle('window:close', () => {
      if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) return
      MAIN_WINDOW.close()
    })
    ipcMain.on('notify:show', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      notifications.show(payload, win)
    })
    ipcMain.on('notify:close', (_event, tag) => {
      notifications.close(tag)
    })

    const settings = await settingsKeeper()
    sidecarManager.setDebugLogs(Boolean(settings.get().debugLogsEnabled))
    void sidecarManager.start()
    const prefs = settings.get()

    const coldStartUrl = kiwiUrlFromArgv(process.argv)
    if (coldStartUrl) pendingKiwiUrl = coldStartUrl

    await createWindow()
    kiwiControl.attach({
      getWindow: () => (MAIN_WINDOW && !MAIN_WINDOW.isDestroyed() ? MAIN_WINDOW : null),
    })
    await kiwiControl.start()
    applyTray(Boolean(prefs.minimizeOnClose))
    onSettingsSaved((next) => applyTray(Boolean(next.minimizeOnClose)))
    initUpdater(() => (MAIN_WINDOW && !MAIN_WINDOW.isDestroyed() ? MAIN_WINDOW : null))
    if (MAIN_WINDOW) bonjourClient.attachWindow(MAIN_WINDOW)
    if (prefs.bonjourEnabled) await bonjourClient.configured(prefs.bonjourServerUrl)

    app.on('activate', function () {
      if (!MAIN_WINDOW || MAIN_WINDOW.isDestroyed()) void createWindow()
      else showMain()
    })
  })

  app.on('window-all-closed', () => {
    if (minimizeOnClose) return
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  app.on('before-quit', () => {
    void sidecarManager.stop()
    kiwiControl.stop()
  })
}
