import type { SettingsData } from './stateKeeper'
import {
  applyMediaSettingsPatch,
  mediaSettingsFromUnknown,
  validateMediaSettingsPatch,
  type MediaSettingsPatch,
} from '../shared/mediaSettings'
import { isEmergencyHotkey } from '../shared/emergencyHotkey'

const DOCK_EDGES = new Set(['top', 'bottom', 'left', 'right'])

export type SettingsPatch = Partial<SettingsData>

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const normalizeSettings = (value: SettingsData): SettingsData => {
  const media = mediaSettingsFromUnknown(value)
  return {
    ...value,
    ...media,
  }
}

export const validateSettingsPatch = (
  value: unknown,
): { ok: true; patch: SettingsPatch } | { ok: false; error: string } => {
  if (!isPlainObject(value)) return { ok: false, error: 'Settings patch must be an object' }
  const patch: SettingsPatch = {}
  if ('username' in value) {
    if (
      typeof value.username !== 'string' ||
      value.username.length === 0 ||
      value.username.length >= 32
    ) {
      return { ok: false, error: 'Invalid username' }
    }
    patch.username = value.username
  }
  if ('foregroundColor' in value) {
    if (
      typeof value.foregroundColor !== 'string' ||
      !/^#[0-9A-F]{6}$/i.test(value.foregroundColor)
    ) {
      return { ok: false, error: 'Invalid foregroundColor' }
    }
    patch.foregroundColor = value.foregroundColor
  }
  if ('backgroundColor' in value) {
    if (
      typeof value.backgroundColor !== 'string' ||
      !/^#[0-9A-F]{6}$/i.test(value.backgroundColor)
    ) {
      return { ok: false, error: 'Invalid backgroundColor' }
    }
    patch.backgroundColor = value.backgroundColor
  }
  if ('language' in value) {
    if (
      typeof value.language !== 'string' ||
      value.language.length === 0 ||
      value.language.length > 16
    ) {
      return { ok: false, error: 'Invalid language' }
    }
    patch.language = value.language
  }
  if ('isMicrophoneEnabledOnConnect' in value) {
    if (typeof value.isMicrophoneEnabledOnConnect !== 'boolean') {
      return { ok: false, error: 'Invalid isMicrophoneEnabledOnConnect' }
    }
    patch.isMicrophoneEnabledOnConnect = value.isMicrophoneEnabledOnConnect
  }
  if ('recordRemoteScreen' in value) {
    if (typeof value.recordRemoteScreen !== 'boolean') {
      return { ok: false, error: 'Invalid recordRemoteScreen' }
    }
    patch.recordRemoteScreen = value.recordRemoteScreen
  }
  if ('hardwareVideoAcceleration' in value) {
    if (typeof value.hardwareVideoAcceleration !== 'boolean') {
      return { ok: false, error: 'Invalid hardwareVideoAcceleration' }
    }
    patch.hardwareVideoAcceleration = value.hardwareVideoAcceleration
  }
  if ('debugLogsEnabled' in value) {
    if (typeof value.debugLogsEnabled !== 'boolean') {
      return { ok: false, error: 'Invalid debugLogsEnabled' }
    }
    patch.debugLogsEnabled = value.debugLogsEnabled
  }
  if ('e2eeEnabled' in value) {
    if (typeof value.e2eeEnabled !== 'boolean') return { ok: false, error: 'Invalid e2eeEnabled' }
    patch.e2eeEnabled = value.e2eeEnabled
  }
  if ('mediaE2eeEnabled' in value) {
    if (typeof value.mediaE2eeEnabled !== 'boolean') {
      return { ok: false, error: 'Invalid mediaE2eeEnabled' }
    }
    patch.mediaE2eeEnabled = value.mediaE2eeEnabled
  }
  if ('iceServers' in value) {
    if (!Array.isArray(value.iceServers)) return { ok: false, error: 'Invalid iceServers' }
    patch.iceServers = value.iceServers as SettingsData['iceServers']
  }
  if ('bonjourEnabled' in value) {
    if (typeof value.bonjourEnabled !== 'boolean')
      return { ok: false, error: 'Invalid bonjourEnabled' }
    patch.bonjourEnabled = value.bonjourEnabled
  }
  if ('bonjourServerUrl' in value) {
    if (typeof value.bonjourServerUrl !== 'string') {
      return { ok: false, error: 'Invalid bonjourServerUrl' }
    }
    patch.bonjourServerUrl = value.bonjourServerUrl
  }
  if ('emergencyHotkey' in value) {
    if (!isEmergencyHotkey(value.emergencyHotkey)) {
      return { ok: false, error: 'Invalid emergencyHotkey' }
    }
    patch.emergencyHotkey = value.emergencyHotkey
  }
  if ('minimizeOnClose' in value) {
    if (typeof value.minimizeOnClose !== 'boolean') {
      return { ok: false, error: 'Invalid minimizeOnClose' }
    }
    patch.minimizeOnClose = value.minimizeOnClose
  }
  if ('sessionDockEdge' in value) {
    if (typeof value.sessionDockEdge !== 'string' || !DOCK_EDGES.has(value.sessionDockEdge)) {
      return { ok: false, error: 'Invalid sessionDockEdge' }
    }
    patch.sessionDockEdge = value.sessionDockEdge as SettingsData['sessionDockEdge']
  }
  if ('scriptsEnabled' in value) {
    if (typeof value.scriptsEnabled !== 'boolean') {
      return { ok: false, error: 'Invalid scriptsEnabled' }
    }
    patch.scriptsEnabled = value.scriptsEnabled
  }
  if ('scriptShellEnabled' in value) {
    if (typeof value.scriptShellEnabled !== 'boolean') {
      return { ok: false, error: 'Invalid scriptShellEnabled' }
    }
    patch.scriptShellEnabled = value.scriptShellEnabled
  }

  const mediaPatch = validateMediaSettingsPatch(
    Object.fromEntries(
      Object.entries(value).filter(([key]) =>
        [
          'cameraDeviceId',
          'microphoneDeviceId',
          'audioOutputDeviceId',
          'cameraEffect',
          'cameraEffectQuality',
        ].includes(key),
      ),
    ),
  )
  if (
    'cameraDeviceId' in value ||
    'microphoneDeviceId' in value ||
    'audioOutputDeviceId' in value ||
    'cameraEffect' in value ||
    'cameraEffectQuality' in value
  ) {
    if (!mediaPatch.ok) return mediaPatch
    Object.assign(patch, mediaPatch.patch)
  }

  return { ok: true, patch }
}

export const applySettingsPatch = (current: SettingsData, patch: SettingsPatch): SettingsData => {
  const media = applyMediaSettingsPatch(mediaSettingsFromUnknown(current), {
    cameraDeviceId: patch.cameraDeviceId,
    microphoneDeviceId: patch.microphoneDeviceId,
    audioOutputDeviceId: patch.audioOutputDeviceId,
    cameraEffect: patch.cameraEffect,
    cameraEffectQuality: patch.cameraEffectQuality,
  } satisfies MediaSettingsPatch)
  return normalizeSettings({
    ...current,
    ...patch,
    ...media,
  })
}

export const isMediaOnlyPatch = (patch: SettingsPatch): boolean =>
  Object.keys(patch).every((key) =>
    [
      'cameraDeviceId',
      'microphoneDeviceId',
      'audioOutputDeviceId',
      'cameraEffect',
      'cameraEffectQuality',
    ].includes(key),
  )
