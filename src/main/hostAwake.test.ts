import { describe, expect, it, vi } from 'vitest'
import { createHostAwake, type HostAwakeBlocker } from './hostAwake'

const fakeBlocker = (): HostAwakeBlocker & {
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  isStarted: ReturnType<typeof vi.fn>
} => {
  let current: number | null = null
  let next = 1
  const isStarted = vi.fn((id: number) => current === id)
  const start = vi.fn(() => {
    current = next
    next += 1
    return current
  })
  const stop = vi.fn((id: number) => {
    if (current === id) current = null
  })
  return { start, stop, isStarted }
}

describe('createHostAwake', () => {
  it('holds one blocker while either share or control is active', () => {
    const blocker = fakeBlocker()
    const setHostAwake = createHostAwake(() => blocker)
    setHostAwake('share', true)
    setHostAwake('control', true)
    expect(blocker.start).toHaveBeenCalledTimes(1)
    setHostAwake('share', false)
    expect(blocker.stop).not.toHaveBeenCalled()
    setHostAwake('control', false)
    expect(blocker.stop).toHaveBeenCalledTimes(1)
  })

  it('starts again after both reasons go idle', () => {
    const blocker = fakeBlocker()
    const setHostAwake = createHostAwake(() => blocker)
    setHostAwake('control', true)
    setHostAwake('control', false)
    setHostAwake('share', true)
    expect(blocker.start).toHaveBeenCalledTimes(2)
    expect(blocker.isStarted(blocker.start.mock.results[1]?.value as number)).toBe(true)
  })

  it('does nothing when the platform has no power save blocker', () => {
    const setHostAwake = createHostAwake(() => null)
    expect(() => {
      setHostAwake('share', true)
      setHostAwake('share', false)
    }).not.toThrow()
  })
})
