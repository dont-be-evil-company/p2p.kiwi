import { describe, expect, it, vi } from 'vitest'
import { MediaDeviceManager } from './mediaDeviceManager'

describe('MediaDeviceManager', () => {
  it('enumerates camera, microphone and output devices without opening capture', async () => {
    const enumerateDevices = vi.fn(async () => [
      { deviceId: 'cam-1', kind: 'videoinput', label: 'FaceTime', groupId: 'g1' },
      { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in', groupId: 'g1' },
      { deviceId: 'spk-1', kind: 'audiooutput', label: 'Headphones', groupId: 'g2' },
    ])
    const manager = new MediaDeviceManager({
      enumerateDevices,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    const snapshot = await manager.refresh()
    expect(snapshot.cameras.map((device) => device.deviceId)).toEqual(['', 'cam-1'])
    expect(snapshot.microphones.map((device) => device.deviceId)).toEqual(['', 'mic-1'])
    expect(snapshot.audioOutputs.map((device) => device.deviceId)).toEqual(['', 'spk-1'])
    expect(enumerateDevices).toHaveBeenCalledTimes(1)
    manager.dispose()
  })

  it('keeps a saved unavailable preference visible without treating it as effective', async () => {
    const manager = new MediaDeviceManager({
      enumerateDevices: async () => [],
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    await manager.refresh()
    const listed = manager.withPreference('audioinput', 'missing-mic', '')
    expect(listed.some((device) => device.deviceId === 'missing-mic' && !device.available)).toBe(
      true,
    )
    expect(manager.isAvailable('audioinput', 'missing-mic')).toBe(false)
    manager.dispose()
  })

  it('debounces devicechange events and ignores stale refreshes after dispose', async () => {
    vi.useFakeTimers()
    let notify: (() => void) | undefined
    const enumerateDevices = vi.fn(async () => [])
    const manager = new MediaDeviceManager({
      enumerateDevices,
      addEventListener: (_type, listener) => {
        notify = listener
      },
      removeEventListener: vi.fn(),
      debounceMs: 50,
    })
    manager.start()
    notify?.()
    notify?.()
    await vi.advanceTimersByTimeAsync(50)
    expect(enumerateDevices).toHaveBeenCalledTimes(1)
    manager.dispose()
    notify?.()
    await vi.advanceTimersByTimeAsync(50)
    expect(enumerateDevices).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
