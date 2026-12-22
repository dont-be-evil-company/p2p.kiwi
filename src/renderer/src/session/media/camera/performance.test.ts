import { describe, expect, it } from 'vitest'
import {
  budgetFromCpuCeiling,
  clampQuality,
  initialAdaptiveQuality,
  stepAdaptiveQuality,
} from './performance'

describe('camera performance adaptation', () => {
  it('never exceeds the room CPU budget', () => {
    expect(
      clampQuality('high', budgetFromCpuCeiling({ maxScreen: 'low', maxCamera: 'medium' }), 'high'),
    ).toBe('medium')
    expect(clampQuality('auto', 'low', 'high')).toBe('low')
  })

  it('uses hysteresis before raising quality', () => {
    let state = initialAdaptiveQuality()
    state = stepAdaptiveQuality(state, { inferenceMs: 10, dropped: false, now: 1000 })
    expect(state.quality).toBe('medium')
    state = stepAdaptiveQuality(state, { inferenceMs: 10, dropped: false, now: 4000 })
    expect(state.quality).toBe('high')
  })

  it('drops quality quickly when inference overruns', () => {
    const state = stepAdaptiveQuality(initialAdaptiveQuality(), {
      inferenceMs: 80,
      dropped: true,
      now: 1000,
    })
    expect(state.quality).toBe('low')
  })
})
