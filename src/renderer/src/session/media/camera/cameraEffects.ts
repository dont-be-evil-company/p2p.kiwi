import type { CameraEffect } from '../types'
import type { EffectiveCameraQuality } from '../types'
import { QUALITY_PROFILES } from './performance'

export type CameraEffectProcessor = {
  start: (
    source: MediaStreamTrack,
    effect: CameraEffect,
    quality: EffectiveCameraQuality,
  ) => Promise<MediaStreamTrack>
  setSource: (source: MediaStreamTrack) => Promise<void>
  setEffect: (effect: CameraEffect) => Promise<void>
  setQuality: (quality: EffectiveCameraQuality) => void
  setBackground?: (blob: Blob | null) => Promise<void>
  stop: () => Promise<void>
}

export type CameraEffectFactory = () => Promise<CameraEffectProcessor>

let factory: CameraEffectFactory | null = null

export const setCameraEffectFactory = (next: CameraEffectFactory | null): void => {
  factory = next
}

export const loadCameraEffectProcessor = async (): Promise<CameraEffectProcessor> => {
  if (factory) return factory()
  const module = await import('./segmenter')
  return module.createCameraEffectProcessor()
}

export const effectNeedsProcessing = (effect: CameraEffect): boolean => effect.mode !== 'none'

export const profileFor = (quality: EffectiveCameraQuality) => QUALITY_PROFILES[quality]
