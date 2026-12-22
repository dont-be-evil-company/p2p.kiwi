import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioOutputManager } from './audioOutputManager'

describe('AudioOutputManager', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubSinkSupport = (): void => {
    vi.stubGlobal(
      'Audio',
      class {
        setSinkId = vi.fn(async () => undefined)
      },
    )
  }

  it('applies the selected sink to every registered element', async () => {
    stubSinkSupport()
    const manager = new AudioOutputManager()
    const first = { setSinkId: vi.fn(async () => undefined) }
    const second = { setSinkId: vi.fn(async () => undefined) }
    manager.register(first as never)
    manager.register(second as never)
    expect(manager.isSupported()).toBe(true)
    await manager.setDevice('spk-2')
    expect(first.setSinkId).toHaveBeenCalledWith('spk-2')
    expect(second.setSinkId).toHaveBeenCalledWith('spk-2')
  })

  it('rolls back already switched elements when one sink change fails', async () => {
    stubSinkSupport()
    const manager = new AudioOutputManager()
    const first = { setSinkId: vi.fn(async () => undefined) }
    const second = {
      setSinkId: vi.fn(async (deviceId: string) => {
        if (deviceId === 'spk-2') throw new Error('missing')
      }),
    }
    manager.register(first as never)
    manager.register(second as never)
    expect(manager.isSupported()).toBe(true)
    await expect(manager.setDevice('spk-2')).rejects.toThrow('missing')
    expect(first.setSinkId).toHaveBeenLastCalledWith('')
  })
})
