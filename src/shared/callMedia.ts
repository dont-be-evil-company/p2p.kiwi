import { isBackgroundId, isCameraEffect, isCameraEffectQuality, isDeviceId } from './mediaSettings'
import type { CallMediaCommand, CallMediaCommandRequest } from './mediaTypes'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const parseCallMediaCommand = (value: unknown): CallMediaCommand | null => {
  if (!isPlainObject(value) || typeof value.type !== 'string') return null
  switch (value.type) {
    case 'refresh-devices':
    case 'unlock-labels':
    case 'import-background':
      return { type: value.type }
    case 'set-camera':
    case 'set-microphone':
    case 'set-audio-output':
      return isDeviceId(value.deviceId) ? { type: value.type, deviceId: value.deviceId } : null
    case 'set-camera-enabled':
    case 'set-microphone-enabled':
      return typeof value.enabled === 'boolean'
        ? { type: value.type, enabled: value.enabled }
        : null
    case 'set-camera-effect':
      return isCameraEffect(value.effect) ? { type: value.type, effect: value.effect } : null
    case 'set-camera-quality':
      return isCameraEffectQuality(value.quality)
        ? { type: value.type, quality: value.quality }
        : null
    case 'delete-background':
      if (!isBackgroundId(value.backgroundId)) return null
      if (value.replacement !== undefined && !isCameraEffect(value.replacement)) return null
      return {
        type: 'delete-background',
        backgroundId: value.backgroundId,
        replacement: value.replacement,
      }
    default:
      return null
  }
}

export const isCallOverlaySender = (
  senderId: number,
  overlayContentsId: number | null | undefined,
): boolean => overlayContentsId != null && senderId === overlayContentsId

export const isCallMainSender = (
  senderId: number,
  mainContentsId: number | null | undefined,
): boolean => mainContentsId != null && senderId === mainContentsId

export const parseCallMediaCommandRequest = (value: unknown): CallMediaCommandRequest | null => {
  if (!isPlainObject(value)) return null
  if (
    typeof value.requestId !== 'string' ||
    value.requestId.length === 0 ||
    value.requestId.length > 80
  ) {
    return null
  }
  if (typeof value.sessionGeneration !== 'number' || !Number.isFinite(value.sessionGeneration)) {
    return null
  }
  const command = parseCallMediaCommand(value.command)
  if (!command) return null
  return {
    requestId: value.requestId,
    sessionGeneration: value.sessionGeneration,
    command,
  }
}
