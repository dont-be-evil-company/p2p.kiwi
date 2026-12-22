import type { CameraEffectQuality, EffectiveCameraQuality } from '../types'
import type { CpuCeiling } from '../../adaptive/types'

export type QualityProfile = {
  outputHeight: number
  outputFps: number
  inferenceFps: number
  inferenceHeight: number
  blurPasses: number
}

export const QUALITY_PROFILES: Record<EffectiveCameraQuality, QualityProfile> = {
  high: { outputHeight: 720, outputFps: 30, inferenceFps: 24, inferenceHeight: 256, blurPasses: 2 },
  medium: {
    outputHeight: 540,
    outputFps: 24,
    inferenceFps: 15,
    inferenceHeight: 192,
    blurPasses: 2,
  },
  low: { outputHeight: 360, outputFps: 15, inferenceFps: 8, inferenceHeight: 144, blurPasses: 1 },
}

const QUALITY_RANK: Record<EffectiveCameraQuality, number> = {
  low: 0,
  medium: 1,
  high: 2,
}

const QUALITY_BY_RANK: EffectiveCameraQuality[] = ['low', 'medium', 'high']

export type AdaptiveQualityState = {
  quality: EffectiveCameraQuality
  goodSince: number | null
  lastChangeAt: number
}

export const initialAdaptiveQuality = (): AdaptiveQualityState => ({
  quality: 'medium',
  goodSince: null,
  lastChangeAt: 0,
})

export const budgetFromCpuCeiling = (ceiling: CpuCeiling | undefined): EffectiveCameraQuality => {
  if (!ceiling) return 'high'
  if (ceiling.maxCamera === 'suspended' || ceiling.maxCamera === 'low') return 'low'
  if (ceiling.maxCamera === 'medium') return 'medium'
  return 'high'
}

export const clampQuality = (
  requested: CameraEffectQuality,
  budget: EffectiveCameraQuality,
  autoQuality: EffectiveCameraQuality,
): EffectiveCameraQuality => {
  const wanted = requested === 'auto' ? autoQuality : requested
  return QUALITY_RANK[wanted] <= QUALITY_RANK[budget] ? wanted : budget
}

export const stepAdaptiveQuality = (
  state: AdaptiveQualityState,
  sample: { inferenceMs: number; dropped: boolean; now: number },
  holdMs = 2500,
): AdaptiveQualityState => {
  const next = { ...state }
  const overloaded = sample.dropped || sample.inferenceMs > 45
  const comfortable = !sample.dropped && sample.inferenceMs < 22
  if (overloaded && next.quality !== 'low' && sample.now - next.lastChangeAt >= 800) {
    next.quality = QUALITY_BY_RANK[QUALITY_RANK[next.quality] - 1] ?? 'low'
    next.goodSince = null
    next.lastChangeAt = sample.now
    return next
  }
  if (comfortable) {
    if (next.goodSince === null) next.goodSince = sample.now
    if (
      next.quality !== 'high' &&
      sample.now - next.goodSince >= holdMs &&
      sample.now - next.lastChangeAt >= holdMs
    ) {
      next.quality = QUALITY_BY_RANK[QUALITY_RANK[next.quality] + 1] ?? 'high'
      next.goodSince = sample.now
      next.lastChangeAt = sample.now
    }
    return next
  }
  next.goodSince = null
  return next
}
