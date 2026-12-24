export type RemoteCursorData = {
  id: string
  name: string
  foregroundColor: string
  backgroundColor: string
  x: number
  y: number
  sourceId?: string
}

type IceServer = {
  urls: string
  username?: string
  credential?: string
}

export type SettingsData = {
  username: string
  foregroundColor: string
  backgroundColor: string
  language?: string
  isMicrophoneEnabledOnConnect: boolean
  recordRemoteScreen?: boolean
  hardwareVideoAcceleration: boolean
  debugLogsEnabled: boolean
  e2eeEnabled?: boolean
  mediaE2eeEnabled?: boolean
  cameraDeviceId?: string
  microphoneDeviceId?: string
  audioOutputDeviceId?: string
  cameraEffect?: import('../../shared/mediaSettings').CameraEffect
  cameraEffectQuality?: import('../../shared/mediaSettings').CameraEffectQuality
  iceServers: IceServer[]
  bonjourEnabled?: boolean
  bonjourServerUrl?: string
  minimizeOnClose?: boolean
  sessionDockEdge?: 'top' | 'bottom' | 'left' | 'right'
  emergencyHotkey?: {
    ctrl: boolean
    alt: boolean
    shift: boolean
    meta: boolean
    key: 'Escape'
  }
}

export type ScreenShareSource = {
  id: string
  name: string
  thumbnail: string
  appIcon: string | null
  isScreen: boolean
}

export type ViewName = 'join' | 'host' | 'boards' | 'settings' | 'about' | 'debug' | 'bonjour'
