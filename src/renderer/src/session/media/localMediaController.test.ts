import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MEDIA_SETTINGS } from '../../../../shared/mediaSettings'
import { LocalMediaController } from './localMediaController.svelte'

class FakeStream {
  id = `stream-${Math.random().toString(36).slice(2)}`
  private tracks: MediaStreamTrack[]
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks]
  }
  getTracks(): MediaStreamTrack[] {
    return [...this.tracks]
  }
  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === 'audio')
  }
  getVideoTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === 'video')
  }
  addTrack(track: MediaStreamTrack): void {
    if (!this.tracks.includes(track)) this.tracks.push(track)
  }
  removeTrack(track: MediaStreamTrack): void {
    this.tracks = this.tracks.filter((item) => item !== track)
  }
}

const mediaTrack = (kind: 'audio' | 'video', id: string, deviceId: string): MediaStreamTrack =>
  ({
    id,
    kind,
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getSettings: () => ({ deviceId }),
  }) as unknown as MediaStreamTrack

const stubEnvironment = (getUserMedia: ReturnType<typeof vi.fn>): void => {
  vi.stubGlobal('MediaStream', FakeStream)
  vi.stubGlobal(
    'Audio',
    class {
      setSinkId = vi.fn(async () => undefined)
    },
  )
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: vi.fn(async () => [
        { deviceId: 'cam-1', kind: 'videoinput', label: 'Cam', groupId: 'g' },
        { deviceId: 'cam-2', kind: 'videoinput', label: 'Cam 2', groupId: 'g' },
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Mic', groupId: 'g' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'Mic 2', groupId: 'g' },
        { deviceId: 'spk-1', kind: 'audiooutput', label: 'Spk', groupId: 'g' },
      ]),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getUserMedia,
    },
  })
}

describe('LocalMediaController', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists a camera device change while the camera stays off', async () => {
    const persist = vi.fn(async () => undefined)
    const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      if (constraints.video) return new FakeStream([mediaTrack('video', 'cam', 'cam-1')])
      return new FakeStream([mediaTrack('audio', 'mic', 'mic-1')])
    })
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: persist,
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize(DEFAULT_MEDIA_SETTINGS, true)
    await controller.setCameraDevice('cam-2')
    expect(controller.camera.isEnabled()).toBe(false)
    expect(persist).toHaveBeenCalledWith({ cameraDeviceId: 'cam-2' })
    expect(getUserMedia.mock.calls.every((call) => !call[0]?.video)).toBe(true)
    await controller.dispose()
  })

  it('does not persist a failed live microphone switch', async () => {
    const persist = vi.fn(async () => undefined)
    const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      const audio = constraints.audio
      if (
        audio &&
        typeof audio === 'object' &&
        audio.deviceId &&
        typeof audio.deviceId === 'object'
      ) {
        const exact = (audio.deviceId as { exact?: string }).exact
        if (exact === 'mic-2') {
          const error = new Error('missing')
          error.name = 'OverconstrainedError'
          throw error
        }
      }
      return new FakeStream([mediaTrack('audio', 'mic', 'mic-1')])
    })
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: persist,
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize({ ...DEFAULT_MEDIA_SETTINGS, microphoneDeviceId: 'mic-1' }, true)
    persist.mockClear()
    await expect(controller.setMicrophoneDevice('mic-2')).rejects.toThrow()
    expect(persist).not.toHaveBeenCalled()
    expect(controller.snapshot().preferredMicrophoneDeviceId).toBe('mic-1')
    await controller.dispose()
  })

  it('reports persistence failure without rolling back a successful live switch', async () => {
    const persist = vi.fn(async () => {
      throw new Error('disk full')
    })
    const getUserMedia = vi.fn(async () => new FakeStream([mediaTrack('audio', 'mic', 'mic-1')]))
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: persist,
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize(DEFAULT_MEDIA_SETTINGS, true)
    await controller.setMicrophoneDevice('mic-2')
    expect(controller.snapshot().error).toBe('settings-persist-failed')
    await controller.dispose()
  })

  it('does not republish state when the CPU camera budget is unchanged', async () => {
    const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      if (constraints.video) return new FakeStream([mediaTrack('video', 'cam', 'cam-1')])
      return new FakeStream([mediaTrack('audio', 'mic', 'mic-1')])
    })
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: vi.fn(async () => undefined),
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize(DEFAULT_MEDIA_SETTINGS, true)
    const onStateChange = vi.fn()
    controller.onStateChange = onStateChange
    controller.setPerformanceBudget({ maxScreen: 'ultra', maxCamera: 'high' })
    const published = onStateChange.mock.calls.length
    controller.setPerformanceBudget({ maxScreen: 'ultra', maxCamera: 'high' })
    expect(onStateChange.mock.calls.length).toBe(published)
    await controller.dispose()
  })

  it('persists a structured-cloneable camera effect', async () => {
    const persist = vi.fn(async (patch: { cameraEffect?: unknown }) => {
      structuredClone(patch)
    })
    const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      if (constraints.video) return new FakeStream([mediaTrack('video', 'cam', 'cam-1')])
      return new FakeStream([mediaTrack('audio', 'mic', 'mic-1')])
    })
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: persist,
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize(DEFAULT_MEDIA_SETTINGS, true)
    persist.mockClear()
    const effect = new Proxy({ mode: 'blur' as const, strength: 'soft' as const }, {})
    await controller.setCameraEffect(effect)
    expect(persist).toHaveBeenCalledTimes(1)
    const persisted = persist.mock.calls[0]?.[0]
    expect(persisted).toEqual({ cameraEffect: { mode: 'blur', strength: 'soft' } })
    expect(structuredClone(persisted)).toEqual(persisted)
    await controller.dispose()
  })

  it('releases capture resources on teardown', async () => {
    const mic = mediaTrack('audio', 'mic', 'mic-1')
    const getUserMedia = vi.fn(async () => new FakeStream([mic]))
    stubEnvironment(getUserMedia)
    const controller = new LocalMediaController({
      publishMicrophone: vi.fn(async () => undefined),
      publishCamera: vi.fn(async () => undefined),
      persistMediaSettings: vi.fn(async () => undefined),
      loadBackground: vi.fn(async () => null),
    })
    await controller.initialize(DEFAULT_MEDIA_SETTINGS, true)
    await controller.dispose()
    expect(mic.stop).toHaveBeenCalled()
    expect(controller.snapshot().hasAudioInput).toBe(false)
  })
})
