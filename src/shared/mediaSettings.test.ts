import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MEDIA_SETTINGS,
  applyMediaSettingsPatch,
  isCameraEffect,
  mediaSettingsFromUnknown,
  validateMediaSettingsPatch,
} from './mediaSettings'

describe('mediaSettingsFromUnknown', () => {
  it('returns defaults for missing or invalid stored values', () => {
    expect(mediaSettingsFromUnknown(undefined)).toEqual(DEFAULT_MEDIA_SETTINGS)
    expect(
      mediaSettingsFromUnknown({ cameraDeviceId: 12, cameraEffect: { mode: 'sparkle' } }),
    ).toEqual(DEFAULT_MEDIA_SETTINGS)
  })

  it('keeps valid stored media preferences', () => {
    expect(
      mediaSettingsFromUnknown({
        cameraDeviceId: 'cam-1',
        microphoneDeviceId: 'mic-1',
        audioOutputDeviceId: 'spk-1',
        cameraEffect: { mode: 'blur', strength: 'soft' },
        cameraEffectQuality: 'high',
      }),
    ).toEqual({
      cameraDeviceId: 'cam-1',
      microphoneDeviceId: 'mic-1',
      audioOutputDeviceId: 'spk-1',
      cameraEffect: { mode: 'blur', strength: 'soft' },
      cameraEffectQuality: 'high',
    })
  })
})

describe('validateMediaSettingsPatch', () => {
  it('accepts known media keys only', () => {
    expect(validateMediaSettingsPatch({ cameraDeviceId: 'cam-2' })).toEqual({
      ok: true,
      patch: { cameraDeviceId: 'cam-2' },
    })
    expect(validateMediaSettingsPatch({ username: 'Kiwi' }).ok).toBe(false)
    expect(
      validateMediaSettingsPatch({ cameraEffect: { mode: 'blur', strength: 'soft' } }).ok,
    ).toBe(true)
  })

  it('rejects malformed effects and device ids', () => {
    expect(
      validateMediaSettingsPatch({ cameraEffect: { mode: 'image', backgroundId: '../x' } }).ok,
    ).toBe(false)
    expect(validateMediaSettingsPatch({ microphoneDeviceId: 'x'.repeat(600) }).ok).toBe(false)
    expect(isCameraEffect({ mode: 'none' })).toBe(true)
  })
})

describe('applyMediaSettingsPatch', () => {
  it('merges only supplied properties', () => {
    expect(
      applyMediaSettingsPatch(DEFAULT_MEDIA_SETTINGS, {
        cameraDeviceId: 'cam-9',
        cameraEffectQuality: 'low',
      }),
    ).toEqual({
      ...DEFAULT_MEDIA_SETTINGS,
      cameraDeviceId: 'cam-9',
      cameraEffectQuality: 'low',
    })
  })
})
