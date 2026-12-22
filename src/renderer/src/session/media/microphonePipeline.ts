import { openAudioInput, openAudioInputExact } from '../../Utils'
import {
  createLogicalStream,
  isExclusiveDeviceError,
  liveTrack,
  replaceStreamTrack,
  stopStreamTracks,
} from './streamUtils'

export type MicrophoneOpenMode = 'startup' | 'strict'

export class MicrophonePipeline {
  readonly outputStream: MediaStream
  private physicalStream: MediaStream | null = null
  private generation = 0
  private disposed = false
  private userEnabled = true
  private transitioning = false
  private e2eeReady = true
  trackGeneration = 0

  constructor(
    private readonly getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream> = (
      constraints,
    ) => navigator.mediaDevices.getUserMedia(constraints),
  ) {
    this.outputStream = createLogicalStream()
  }

  getPhysicalStream(): MediaStream | null {
    return this.physicalStream
  }

  getTrack(): MediaStreamTrack | null {
    return liveTrack(this.outputStream, 'audio')
  }

  isUserEnabled(): boolean {
    return this.userEnabled
  }

  setUserEnabled(enabled: boolean): void {
    this.userEnabled = enabled
    this.applyPublication()
  }

  setE2eeReady(ready: boolean): void {
    this.e2eeReady = ready
    this.applyPublication()
  }

  setTransitioning(transitioning: boolean): void {
    this.transitioning = transitioning
    this.applyPublication()
  }

  publishedEnabled(): boolean {
    return Boolean(this.getTrack()) && this.userEnabled && !this.transitioning && this.e2eeReady
  }

  async start(
    deviceId: string,
    mode: MicrophoneOpenMode,
  ): Promise<{ usedDefault: boolean; effectiveDeviceId: string }> {
    this.assertAlive()
    const generation = ++this.generation
    const opened =
      mode === 'startup'
        ? await openAudioInput(deviceId, this.getUserMedia)
        : { stream: await openAudioInputExact(deviceId, this.getUserMedia), usedDefault: false }
    if (this.disposed || generation !== this.generation) {
      stopStreamTracks(opened.stream)
      throw new Error('microphone start cancelled')
    }
    const track = liveTrack(opened.stream, 'audio')
    if (!track) {
      stopStreamTracks(opened.stream)
      throw new Error('microphone track missing')
    }
    track.enabled = false
    this.replacePhysical(opened.stream, track)
    this.applyPublication()
    return {
      usedDefault: opened.usedDefault,
      effectiveDeviceId: track.getSettings?.().deviceId ?? deviceId,
    }
  }

  async switchDevice(deviceId: string): Promise<{ effectiveDeviceId: string }> {
    this.assertAlive()
    const generation = ++this.generation
    this.setTransitioning(true)
    const previous = this.physicalStream
    let candidate: MediaStream | null = null
    try {
      try {
        candidate = await openAudioInputExact(deviceId, this.getUserMedia)
      } catch (error) {
        if (!previous || !isExclusiveDeviceError(error)) throw error
        stopStreamTracks(previous)
        this.physicalStream = null
        replaceStreamTrack(this.outputStream, null, 'audio')
        candidate = await openAudioInputExact(deviceId, this.getUserMedia)
      }
      if (this.disposed || generation !== this.generation) {
        stopStreamTracks(candidate)
        throw new Error('microphone switch cancelled')
      }
      const track = liveTrack(candidate, 'audio')
      if (!track) {
        stopStreamTracks(candidate)
        throw new Error('microphone track missing')
      }
      track.enabled = false
      this.replacePhysical(candidate, track)
      if (previous && previous !== candidate) stopStreamTracks(previous)
      this.trackGeneration += 1
      return { effectiveDeviceId: track.getSettings?.().deviceId ?? deviceId }
    } catch (error) {
      if (candidate && candidate !== this.physicalStream) stopStreamTracks(candidate)
      if (!this.physicalStream && previous) {
        try {
          const restored = await openAudioInputExact(
            previous.getAudioTracks()[0]?.getSettings?.().deviceId ?? '',
            this.getUserMedia,
          )
          const restoredTrack = liveTrack(restored, 'audio')
          if (restoredTrack) {
            restoredTrack.enabled = false
            this.replacePhysical(restored, restoredTrack)
          } else {
            stopStreamTracks(restored)
          }
        } catch {
          // Keep the failed state; caller reports the error.
        }
      }
      throw error
    } finally {
      if (generation === this.generation) this.setTransitioning(false)
    }
  }

  handleEnded(): void {
    this.replacePhysical(null, null)
    this.trackGeneration += 1
    this.applyPublication()
  }

  async stop(): Promise<void> {
    this.generation += 1
    stopStreamTracks(this.physicalStream)
    this.physicalStream = null
    replaceStreamTrack(this.outputStream, null, 'audio')
    this.applyPublication()
  }

  dispose(): void {
    this.disposed = true
    void this.stop()
  }

  private replacePhysical(stream: MediaStream | null, track: MediaStreamTrack | null): void {
    this.physicalStream = stream
    replaceStreamTrack(this.outputStream, track, 'audio')
  }

  private applyPublication(): void {
    const track = this.getTrack()
    if (!track) return
    track.enabled = this.publishedEnabled()
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error('microphone pipeline disposed')
  }
}
