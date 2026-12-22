import { describe, expect, it, vi } from 'vitest'
import { MicrophonePipeline } from './microphonePipeline'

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
    return this.tracks
  }
  getVideoTracks(): MediaStreamTrack[] {
    return []
  }
}

const track = (id: string, deviceId: string): MediaStreamTrack =>
  ({
    id,
    kind: 'audio',
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
  }) as unknown as MediaStreamTrack

describe('MicrophonePipeline', () => {
  it('keeps a stable logical stream id across replacements', async () => {
    vi.stubGlobal(
      'MediaStream',
      class {
        id = 'logical'
        tracks: MediaStreamTrack[] = []
        getTracks() {
          return this.tracks
        }
        getAudioTracks() {
          return this.tracks
        }
        getVideoTracks() {
          return []
        }
        addTrack(next: MediaStreamTrack) {
          this.tracks.push(next)
        }
        removeTrack(next: MediaStreamTrack) {
          this.tracks = this.tracks.filter((item) => item !== next)
        }
      },
    )
    const first = track('a', 'mic-1')
    const second = track('b', 'mic-2')
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(new FakeStream([first]))
      .mockResolvedValueOnce(new FakeStream([second]))
    const pipeline = new MicrophonePipeline(getUserMedia as never)
    const logicalId = pipeline.outputStream.id
    await pipeline.start('mic-1', 'strict')
    pipeline.setUserEnabled(false)
    await pipeline.switchDevice('mic-2')
    expect(pipeline.outputStream.id).toBe(logicalId)
    expect(pipeline.getTrack()?.id).toBe('b')
    expect(pipeline.getTrack()?.enabled).toBe(false)
    pipeline.dispose()
  })

  it('restores the previous microphone when a live switch fails', async () => {
    vi.stubGlobal(
      'MediaStream',
      class {
        id = 'logical'
        tracks: MediaStreamTrack[] = []
        getTracks() {
          return this.tracks
        }
        getAudioTracks() {
          return this.tracks
        }
        getVideoTracks() {
          return []
        }
        addTrack(next: MediaStreamTrack) {
          this.tracks.push(next)
        }
        removeTrack(next: MediaStreamTrack) {
          this.tracks = this.tracks.filter((item) => item !== next)
        }
      },
    )
    const first = track('a', 'mic-1')
    const restored = track('c', 'mic-1')
    const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      const audio = constraints.audio
      const exact =
        audio && typeof audio === 'object' && audio.deviceId && typeof audio.deviceId === 'object'
          ? (audio.deviceId as { exact?: string }).exact
          : ''
      if (exact === 'mic-2') {
        const error = new Error('busy')
        error.name = 'NotReadableError'
        throw error
      }
      if (getUserMedia.mock.calls.length === 1) return new FakeStream([first])
      return new FakeStream([restored])
    })
    const pipeline = new MicrophonePipeline(getUserMedia as never)
    await pipeline.start('mic-1', 'strict')
    await expect(pipeline.switchDevice('mic-2')).rejects.toMatchObject({ name: 'NotReadableError' })
    expect(pipeline.getTrack()?.id).toBe('c')
    pipeline.dispose()
  })

  it('stops capture tracks on dispose', async () => {
    vi.stubGlobal(
      'MediaStream',
      class {
        id = 'logical'
        tracks: MediaStreamTrack[] = []
        getTracks() {
          return this.tracks
        }
        getAudioTracks() {
          return this.tracks
        }
        getVideoTracks() {
          return []
        }
        addTrack(next: MediaStreamTrack) {
          this.tracks.push(next)
        }
        removeTrack(next: MediaStreamTrack) {
          this.tracks = this.tracks.filter((item) => item !== next)
        }
      },
    )
    const first = track('a', 'mic-1')
    const pipeline = new MicrophonePipeline(vi.fn(async () => new FakeStream([first])) as never)
    await pipeline.start('mic-1', 'strict')
    pipeline.dispose()
    expect(first.stop).toHaveBeenCalled()
  })
})
