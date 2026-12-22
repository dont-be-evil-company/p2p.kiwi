export type CameraEffect =
  | { mode: 'none' }
  | {
      mode: 'blur'
      strength: 'soft' | 'strong'
    }
  | {
      mode: 'image'
      backgroundId: string
    }

export type CameraEffectQuality = 'auto' | 'low' | 'medium' | 'high'

export type MediaSettings = {
  cameraDeviceId: string
  microphoneDeviceId: string
  audioOutputDeviceId: string
  cameraEffect: CameraEffect
  cameraEffectQuality: CameraEffectQuality
}

export type MediaSettingsPatch = Partial<MediaSettings>

export const DEFAULT_MEDIA_SETTINGS: MediaSettings = {
  cameraDeviceId: '',
  microphoneDeviceId: '',
  audioOutputDeviceId: '',
  cameraEffect: { mode: 'none' },
  cameraEffectQuality: 'auto',
}

export const MEDIA_SETTINGS_KEYS = [
  'cameraDeviceId',
  'microphoneDeviceId',
  'audioOutputDeviceId',
  'cameraEffect',
  'cameraEffectQuality',
] as const

export type MediaSettingsKey = (typeof MEDIA_SETTINGS_KEYS)[number]

const DEVICE_ID_MAX = 512
const BACKGROUND_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/

export const isCameraEffectQuality = (value: unknown): value is CameraEffectQuality =>
  value === 'auto' || value === 'low' || value === 'medium' || value === 'high'

export const isDeviceId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= DEVICE_ID_MAX

export const isBackgroundId = (value: unknown): value is string =>
  typeof value === 'string' && BACKGROUND_ID_RE.test(value)

export const isCameraEffect = (value: unknown): value is CameraEffect => {
  if (!value || typeof value !== 'object') return false
  const effect = value as { mode?: unknown; strength?: unknown; backgroundId?: unknown }
  if (effect.mode === 'none') return true
  if (effect.mode === 'blur') return effect.strength === 'soft' || effect.strength === 'strong'
  if (effect.mode === 'image') return isBackgroundId(effect.backgroundId)
  return false
}

export const normalizeCameraEffect = (value: unknown): CameraEffect =>
  isCameraEffect(value) ? value : { mode: 'none' }

export const normalizeCameraEffectQuality = (value: unknown): CameraEffectQuality =>
  isCameraEffectQuality(value) ? value : 'auto'

export const normalizeDeviceId = (value: unknown): string => (isDeviceId(value) ? value : '')

export const mediaSettingsFromUnknown = (value: unknown): MediaSettings => {
  const data = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    cameraDeviceId: normalizeDeviceId(data.cameraDeviceId),
    microphoneDeviceId: normalizeDeviceId(data.microphoneDeviceId),
    audioOutputDeviceId: normalizeDeviceId(data.audioOutputDeviceId),
    cameraEffect: normalizeCameraEffect(data.cameraEffect),
    cameraEffectQuality: normalizeCameraEffectQuality(data.cameraEffectQuality),
  }
}

export const validateMediaSettingsPatch = (
  value: unknown,
): { ok: true; patch: MediaSettingsPatch } | { ok: false; error: string } => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Media settings patch must be an object' }
  }
  const input = value as Record<string, unknown>
  const patch: MediaSettingsPatch = {}
  for (const key of Object.keys(input)) {
    if (!MEDIA_SETTINGS_KEYS.includes(key as MediaSettingsKey)) {
      return { ok: false, error: `Unknown media setting: ${key}` }
    }
  }
  if ('cameraDeviceId' in input) {
    if (!isDeviceId(input.cameraDeviceId)) return { ok: false, error: 'Invalid cameraDeviceId' }
    patch.cameraDeviceId = input.cameraDeviceId
  }
  if ('microphoneDeviceId' in input) {
    if (!isDeviceId(input.microphoneDeviceId)) {
      return { ok: false, error: 'Invalid microphoneDeviceId' }
    }
    patch.microphoneDeviceId = input.microphoneDeviceId
  }
  if ('audioOutputDeviceId' in input) {
    if (!isDeviceId(input.audioOutputDeviceId)) {
      return { ok: false, error: 'Invalid audioOutputDeviceId' }
    }
    patch.audioOutputDeviceId = input.audioOutputDeviceId
  }
  if ('cameraEffect' in input) {
    if (!isCameraEffect(input.cameraEffect)) return { ok: false, error: 'Invalid cameraEffect' }
    patch.cameraEffect = input.cameraEffect
  }
  if ('cameraEffectQuality' in input) {
    if (!isCameraEffectQuality(input.cameraEffectQuality)) {
      return { ok: false, error: 'Invalid cameraEffectQuality' }
    }
    patch.cameraEffectQuality = input.cameraEffectQuality
  }
  return { ok: true, patch }
}

export const applyMediaSettingsPatch = (
  current: MediaSettings,
  patch: MediaSettingsPatch,
): MediaSettings => ({
  cameraDeviceId: patch.cameraDeviceId ?? current.cameraDeviceId,
  microphoneDeviceId: patch.microphoneDeviceId ?? current.microphoneDeviceId,
  audioOutputDeviceId: patch.audioOutputDeviceId ?? current.audioOutputDeviceId,
  cameraEffect: patch.cameraEffect ?? current.cameraEffect,
  cameraEffectQuality: patch.cameraEffectQuality ?? current.cameraEffectQuality,
})
