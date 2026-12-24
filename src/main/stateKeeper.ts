import { screen } from 'electron'
import settings from 'electron-settings'
import { DEFAULT_EMERGENCY_HOTKEY, type EmergencyHotkey } from '../shared/emergencyHotkey'
import {
  DEFAULT_MEDIA_SETTINGS,
  mediaSettingsFromUnknown,
  type CameraEffect,
  type CameraEffectQuality,
} from '../shared/mediaSettings'
import { debounce } from './utils'
import { SettingsStore } from './settingsStore'

type IceServer = {
  urls: string
  username?: string
  credential?: string
}

export type SettingsData = {
  username: string
  foregroundColor: string
  backgroundColor: string
  language: string
  isMicrophoneEnabledOnConnect: boolean
  recordRemoteScreen: boolean
  hardwareVideoAcceleration: boolean
  debugLogsEnabled: boolean
  e2eeEnabled: boolean
  mediaE2eeEnabled: boolean
  cameraDeviceId: string
  microphoneDeviceId: string
  audioOutputDeviceId: string
  cameraEffect: CameraEffect
  cameraEffectQuality: CameraEffectQuality
  iceServers: IceServer[]
  bonjourEnabled: boolean
  bonjourServerUrl: string
  emergencyHotkey: EmergencyHotkey
  minimizeOnClose: boolean
  sessionDockEdge: 'top' | 'bottom' | 'left' | 'right'
  scriptsEnabled: boolean
  scriptShellEnabled: boolean
}

type Settings = {
  get: () => SettingsData
  set: (data: SettingsData) => Promise<void>
}

type WindowState = {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized: boolean
}

type WindowStateKeeper = WindowState & {
  track: (win: Electron.BrowserWindow) => void
}

type StoredSettings = Partial<SettingsData> & {
  minimizeToTray?: boolean
}

const readStoredSettings = (stored: unknown): SettingsData => {
  const data: StoredSettings =
    stored && typeof stored === 'object' ? (stored as StoredSettings) : {}
  const { minimizeToTray: legacyMinimizeToTray, ...rest } = data
  const media = mediaSettingsFromUnknown({ ...defaultSettings, ...rest })
  return {
    ...defaultSettings,
    ...rest,
    scriptsEnabled: rest.scriptsEnabled !== false,
    scriptShellEnabled: rest.scriptShellEnabled === true,
    ...media,
    minimizeOnClose:
      typeof rest.minimizeOnClose === 'boolean'
        ? rest.minimizeOnClose
        : legacyMinimizeToTray === true,
  }
}

export const defaultSettings: SettingsData = {
  username: 'Kiwi',
  foregroundColor: '#ffffff',
  backgroundColor: '#0099ff',
  language: 'en',
  isMicrophoneEnabledOnConnect: true,
  recordRemoteScreen: false,
  hardwareVideoAcceleration: true,
  debugLogsEnabled: false,
  e2eeEnabled: true,
  mediaE2eeEnabled: true,
  cameraDeviceId: DEFAULT_MEDIA_SETTINGS.cameraDeviceId,
  microphoneDeviceId: DEFAULT_MEDIA_SETTINGS.microphoneDeviceId,
  audioOutputDeviceId: DEFAULT_MEDIA_SETTINGS.audioOutputDeviceId,
  cameraEffect: DEFAULT_MEDIA_SETTINGS.cameraEffect,
  cameraEffectQuality: DEFAULT_MEDIA_SETTINGS.cameraEffectQuality,
  iceServers: [
    {
      urls: 'stun:stun.l.google.com:19302',
    },
  ],
  bonjourEnabled: false,
  bonjourServerUrl: 'https://bonjour.p2p.kiwi',
  emergencyHotkey: DEFAULT_EMERGENCY_HOTKEY,
  minimizeOnClose: false,
  sessionDockEdge: 'bottom',
  scriptsEnabled: true,
  scriptShellEnabled: false,
}

const readLatestSettings = async (): Promise<SettingsData> => {
  const hasSettings = await settings.has('settings')
  if (!hasSettings) return { ...defaultSettings }
  return readStoredSettings(await settings.get('settings'))
}

export const settingsStore = new SettingsStore({
  read: readLatestSettings,
  write: async (data) => {
    await settings.set('settings', data)
  },
})

export const settingsKeeper = async (): Promise<Settings> => {
  const data = await readLatestSettings()
  return {
    get: (): SettingsData => data,
    set: async (next: SettingsData) => {
      await settingsStore.replace(next)
    },
  }
}

export const readSettings = async (): Promise<SettingsData> => settingsStore.read()

export const windowStateKeeper = async (windowName: string): Promise<WindowStateKeeper> => {
  let window: Electron.BrowserWindow
  let windowState: WindowState

  const setBounds = async (): Promise<WindowState> => {
    const hasState = await settings.has(`windowState.${windowName}`)
    if (hasState) {
      return (await settings.get(`windowState.${windowName}`)) as unknown as WindowState
    }

    const size = screen.getPrimaryDisplay().workAreaSize

    return {
      width: size.width / 2,
      height: size.height / 2,
      isMaximized: false,
    }
  }

  const saveState = async (): Promise<void> => {
    const bounds = window.getBounds()
    windowState = {
      ...bounds,
      isMaximized: window.isMaximized(),
    }
    await settings.set(`windowState.${windowName}`, windowState)
  }

  const track = async (win: Electron.BrowserWindow): Promise<void> => {
    window = win
    win.on('move', debounce(saveState, 400))
    win.on('resize', debounce(saveState, 400))
    win.on('unmaximize', debounce(saveState, 400))
  }

  windowState = await setBounds()

  return {
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    isMaximized: windowState.isMaximized,
    track,
  }
}
