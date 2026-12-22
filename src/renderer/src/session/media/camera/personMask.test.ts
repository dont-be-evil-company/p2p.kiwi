import { describe, expect, it } from 'vitest'
import {
  personAlphaFromCategory,
  personAlphaFromConfidence,
  selectPersonConfidenceMask,
} from './personMask'

describe('person mask selection', () => {
  it('uses the single selfie foreground confidence mask', () => {
    const foreground = { id: 'person' }
    expect(selectPersonConfidenceMask([foreground])).toBe(foreground)
  })

  it('uses the person channel when background and person masks are both present', () => {
    const background = { id: 'background' }
    const person = { id: 'person' }
    expect(selectPersonConfidenceMask([background, person])).toBe(person)
  })

  it('does not mutate the MediaPipe confidence buffer while smoothing', () => {
    const values = new Float32Array([0.2, 0.8])
    const { alpha, smoothed } = personAlphaFromConfidence(values, new Float32Array([0.4, 0.6]))
    expect([...values]).toEqual([expect.closeTo(0.2), expect.closeTo(0.8)])
    expect(smoothed[0]).toBeCloseTo(0.27)
    expect(smoothed[1]).toBeCloseTo(0.73)
    expect(alpha[0]).toBe(69)
    expect(alpha[1]).toBe(186)
  })

  it('treats selfie category 0 as person and 255 as background', () => {
    expect([...personAlphaFromCategory(new Uint8Array([0, 255, 1]))]).toEqual([255, 0, 255])
  })
})
