import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_MEDIA_SETTINGS } from '../shared/mediaSettings'
import { SettingsStore } from './settingsStore'
import { applySettingsPatch, validateSettingsPatch } from './settingsPatch'
import type { SettingsData } from './stateKeeper'

vi.mock('electron', () => ({
  screen: {
    getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 720 } }),
  },
}))

const defaultSettings: SettingsData = {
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
  ...DEFAULT_MEDIA_SETTINGS,
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  bonjourEnabled: false,
  bonjourServerUrl: 'https://bonjour.p2p.kiwi',
  emergencyHotkey: { ctrl: true, alt: false, shift: false, meta: false, key: 'Escape' },
  minimizeOnClose: false,
  sessionDockEdge: 'bottom',
  scriptsEnabled: true,
  scriptShellEnabled: false,
}

const memoryStorage = (initial: SettingsData = defaultSettings) => {
  let current = { ...initial }
  return {
    read: async () => ({ ...current }),
    write: async (data: SettingsData) => {
      current = { ...data }
    },
    snapshot: () => current,
  }
}

describe('validateSettingsPatch', () => {
  it('rejects unknown or invalid fields', () => {
    expect(validateSettingsPatch({ sessionDockEdge: 'diagonal' }).ok).toBe(false)
    expect(validateSettingsPatch({ cameraEffect: { mode: 'blur', strength: 'soft' } }).ok).toBe(
      true,
    )
  })
})

describe('SettingsStore', () => {
  it('serializes concurrent patches without dropping unrelated fields', async () => {
    const storage = memoryStorage()
    const store = new SettingsStore(storage)
    await Promise.all([
      store.patch({ sessionDockEdge: 'left' }),
      store.patchMedia({ cameraDeviceId: 'cam-2' }),
      store.patch({ username: 'Peer' }),
    ])
    expect(storage.snapshot().sessionDockEdge).toBe('left')
    expect(storage.snapshot().cameraDeviceId).toBe('cam-2')
    expect(storage.snapshot().username).toBe('Peer')
    expect(storage.snapshot().microphoneDeviceId).toBe('')
  })

  it('does not let a stale full form overwrite later media preferences', async () => {
    const storage = memoryStorage()
    const store = new SettingsStore(storage)
    await store.patchMedia({ microphoneDeviceId: 'mic-live' })
    await store.patch({
      username: 'Kiwi',
      foregroundColor: '#ffffff',
      backgroundColor: '#0099ff',
    })
    expect(storage.snapshot().microphoneDeviceId).toBe('mic-live')
    expect(storage.snapshot().username).toBe('Kiwi')
  })

  it('applies media defaults when reading incomplete stored settings', () => {
    const next = applySettingsPatch(defaultSettings, { cameraDeviceId: 'cam-1' })
    expect(next.audioOutputDeviceId).toBe('')
    expect(next.cameraEffect).toEqual({ mode: 'none' })
    expect(next.cameraEffectQuality).toBe('auto')
  })
})
