import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCameraEffectFactory } from './camera/cameraEffects'
import { CameraPipeline } from './cameraPipeline'

class FakeStream {
  id = 'phys'
  private tracks: MediaStreamTrack[]
  constructor(tracks: MediaStreamTrack[]) {
    this.tracks = tracks
  }
  getTracks(): MediaStreamTrack[] {
    return this.tracks
  }
  getAudioTracks(): MediaStreamTrack[] {
    return []
  }
  getVideoTracks(): MediaStreamTrack[] {
    return this.tracks
  }
}

const videoTrack = (id: string, deviceId: string): MediaStreamTrack =>
  ({
    id,
    kind: 'video',
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getSettings: () => ({ deviceId }),
  }) as unknown as MediaStreamTrack

const stubMediaStream = (): void => {
  vi.stubGlobal(
    'MediaStream',
    class {
      id = `logical-${Math.random().toString(36).slice(2)}`
      tracks: MediaStreamTrack[] = []
      getTracks() {
        return this.tracks
      }
      getAudioTracks() {
        return []
      }
      getVideoTracks() {
        return this.tracks
      }
      addTrack(next: MediaStreamTrack) {
        this.tracks.push(next)
      }
      removeTrack(next: MediaStreamTrack) {
        this.tracks = this.tracks.filter((item) => item !== next)
      }
    },
  )
}

const stubCanvas = (): void => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return {}
      return {
        width: 640,
        height: 360,
        getContext: () => ({
          fillStyle: '',
          fillRect: () => undefined,
        }),
        captureStream: () => new FakeStream([videoTrack('placeholder', '')]),
      }
    },
  })
}

describe('CameraPipeline', () => {
  afterEach(() => {
    setCameraEffectFactory(null)
    vi.unstubAllGlobals()
  })

  it('keeps a stable logical stream id across camera replacements', async () => {
    stubMediaStream()
    const first = videoTrack('cam-a', 'cam-1')
    const second = videoTrack('cam-b', 'cam-2')
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(new FakeStream([first]))
      .mockResolvedValueOnce(new FakeStream([second]))
    const pipeline = new CameraPipeline(getUserMedia as never)
    const logicalId = pipeline.outputStream.id
    await pipeline.start('cam-1')
    await pipeline.setDevice('cam-2')
    expect(pipeline.outputStream.id).toBe(logicalId)
    expect(pipeline.getOutputTrack()?.id).toBe('cam-b')
    expect(first.stop).toHaveBeenCalled()
    await pipeline.dispose()
  })

  it('does not load an effect processor when the camera effect is none', async () => {
    stubMediaStream()
    const factory = vi.fn()
    setCameraEffectFactory(factory)
    const pipeline = new CameraPipeline(
      vi.fn(async () => new FakeStream([videoTrack('cam-a', 'cam-1')])) as never,
    )
    await pipeline.start('cam-1')
    expect(factory).not.toHaveBeenCalled()
    await pipeline.dispose()
  })

  it('publishes a placeholder instead of the raw camera when processing fails', async () => {
    stubMediaStream()
    stubCanvas()
    setCameraEffectFactory(async () => {
      throw new Error('segmenter unavailable')
    })
    const raw = videoTrack('cam-a', 'cam-1')
    const pipeline = new CameraPipeline(vi.fn(async () => new FakeStream([raw])) as never)
    await pipeline.start('cam-1')
    await expect(pipeline.setEffect({ mode: 'blur', strength: 'soft' })).rejects.toThrow(
      'segmenter unavailable',
    )
    expect(pipeline.getOutputTrack()?.id).toBe('placeholder')
    expect(pipeline.getOutputTrack()?.id).not.toBe(raw.id)
    await pipeline.dispose()
  })

  it('cancels an in-flight start when the pipeline is disposed', async () => {
    stubMediaStream()
    let release: ((stream: MediaStream) => void) | undefined
    const pending = new Promise<MediaStream>((resolve) => {
      release = resolve
    })
    const pipeline = new CameraPipeline(vi.fn(() => pending) as never)
    const started = pipeline.start('cam-1')
    await pipeline.dispose()
    release?.(new FakeStream([videoTrack('late', 'cam-1')]) as unknown as MediaStream)
    await expect(started).rejects.toThrow(/cancelled|disposed/)
    expect(pipeline.getOutputTrack()).toBeNull()
  })
})
