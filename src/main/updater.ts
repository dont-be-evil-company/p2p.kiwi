import { app, BrowserWindow, ipcMain } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import log from 'electron-log/main'
import { autoUpdater } from 'electron-updater'
import os from 'os'
import path from 'path'
import type { UpdateState } from '../shared/updates'

const CHECK_DELAY_MS = 5_000
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const UNPACKAGED_MESSAGE = 'unpackaged'
const UNSUPPORTED_MESSAGE = 'unsupported'

let state: UpdateState = {
  status: 'idle',
  version: null,
  percent: null,
  message: null,
}

let checkTimer: ReturnType<typeof setInterval> | null = null

const updateErrorMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : 'Update failed'
  if (
    message.includes('APPIMAGE') ||
    message.includes('SNAP') ||
    /not supported/i.test(message) ||
    /cannot update/i.test(message)
  ) {
    return UNSUPPORTED_MESSAGE
  }
  return message
}

const writeRunningVersion = (): void => {
  if (process.platform !== 'linux' || !app.isPackaged) return
  try {
    const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')
    const dir = path.join(base, 'p2p-kiwi')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'running-version'), `${app.getVersion()}\n`)
  } catch (error) {
    log.warn('Could not record the running version', error)
  }
}

export const initUpdater = (getWindow: () => BrowserWindow | null): void => {
  log.transports.file.level = 'info'
  autoUpdater.logger = log
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  writeRunningVersion()

  const publish = (next: UpdateState): void => {
    state = next
    const window = getWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send('update-state', state)
  }

  const reportInactive = (result: unknown): void => {
    if (result != null) return
    if (
      state.status === 'available' ||
      state.status === 'downloading' ||
      state.status === 'downloaded'
    ) {
      return
    }
    publish({
      status: 'error',
      version: state.version,
      percent: null,
      message: app.isPackaged ? UNSUPPORTED_MESSAGE : UNPACKAGED_MESSAGE,
    })
  }

  const check = (): void => {
    if (!app.isPackaged) return
    void autoUpdater
      .checkForUpdates()
      .then((result) => {
        reportInactive(result)
      })
      .catch((error: unknown) => {
        publish({
          status: 'error',
          version: state.version,
          percent: null,
          message: updateErrorMessage(error),
        })
      })
  }

  autoUpdater.on('checking-for-update', () => {
    publish({ status: 'checking', version: state.version, percent: null, message: null })
  })

  autoUpdater.on('update-available', (info) => {
    publish({ status: 'available', version: info.version, percent: 0, message: null })
  })

  autoUpdater.on('update-not-available', (info) => {
    publish({ status: 'not-available', version: info.version, percent: null, message: null })
  })

  autoUpdater.on('download-progress', (progress) => {
    publish({
      status: 'downloading',
      version: state.version,
      percent: progress.percent,
      message: null,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    publish({ status: 'downloaded', version: info.version, percent: 100, message: null })
  })

  autoUpdater.on('error', (error) => {
    publish({
      status: 'error',
      version: state.version,
      percent: null,
      message: updateErrorMessage(error),
    })
  })

  ipcMain.handle('getUpdateState', (): UpdateState => state)

  ipcMain.handle('checkForUpdates', async (): Promise<UpdateState> => {
    if (!app.isPackaged) {
      publish({ status: 'error', version: null, percent: null, message: UNPACKAGED_MESSAGE })
      return state
    }
    try {
      reportInactive(await autoUpdater.checkForUpdates())
    } catch (error) {
      publish({
        status: 'error',
        version: state.version,
        percent: null,
        message: updateErrorMessage(error),
      })
    }
    return state
  })

  ipcMain.handle('quitAndInstall', (): void => {
    if (state.status !== 'downloaded') return
    autoUpdater.quitAndInstall(true, true)
  })

  if (!app.isPackaged) return

  setTimeout(check, CHECK_DELAY_MS)
  checkTimer = setInterval(check, CHECK_INTERVAL_MS)
  app.on('before-quit', () => {
    if (!checkTimer) return
    clearInterval(checkTimer)
    checkTimer = null
  })
}
