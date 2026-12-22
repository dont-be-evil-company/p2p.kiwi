import { openVideoInputExact } from '../../Utils'
import type { CameraEffect, CameraEffectQuality } from './types'
import type { CameraPerformanceBudget, CameraPipelineState } from './types'
import {
  createLogicalStream,
  isExclusiveDeviceError,
  liveTrack,
  replaceStreamTrack,
  stopStreamTracks,
} from './streamUtils'
import {
  effectNeedsProcessing,
  loadCameraEffectProcessor,
  type CameraEffectProcessor,
} from './camera/cameraEffects'
import {
  budgetFromCpuCeiling,
  clampQuality,
  initialAdaptiveQuality,
  QUALITY_PROFILES,
  stepAdaptiveQuality,
  type AdaptiveQualityState,
} from './camera/performance'
import type { EffectiveCameraQuality } from './types'

export class CameraPipeline {
  readonly outputStream: MediaStream
  state: CameraPipelineState = 'idle'
  trackGeneration = 0
  effectiveQuality: EffectiveCameraQuality = 'medium'
  private physicalStream: MediaStream | null = null
  private processedTrack: MediaStreamTrack | null = null
  private processor: CameraEffectProcessor | null = null
  private generation = 0
  private enabled = false
  private effect: CameraEffect = { mode: 'none' }
  private quality: CameraEffectQuality = 'auto'
  private budget: EffectiveCameraQuality = 'high'
  private adaptive: AdaptiveQualityState = initialAdaptiveQuality()
  private endedHandler: ((event: Event) => void) | null = null
  onSourceEnded: (() => void) | null = null
  onProcessingFailed: ((error: unknown) => void) | null = null
  loadBackground: ((backgroundId: string) => Promise<Blob | null>) | null = null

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

  getOutputTrack(): MediaStreamTrack | null {
    return liveTrack(this.outputStream, 'video')
  }

  isEnabled(): boolean {
    return this.enabled && Boolean(this.getOutputTrack())
  }

  currentEffect(): CameraEffect {
    return this.effect
  }

  setQuality(quality: CameraEffectQuality): void {
    this.quality = quality
    this.refreshQuality()
    this.processor?.setQuality(this.effectiveQuality)
  }

  setPerformanceBudget(budget: CameraPerformanceBudget): void {
    this.budget = budget.maxQuality
    this.refreshQuality()
    this.processor?.setQuality(this.effectiveQuality)
  }

  noteProcessingSample(inferenceMs: number, dropped: boolean): void {
    if (this.quality !== 'auto') return
    this.adaptive = stepAdaptiveQuality(this.adaptive, {
      inferenceMs,
      dropped,
      now: Date.now(),
    })
    this.refreshQuality()
    this.processor?.setQuality(this.effectiveQuality)
  }

  async start(deviceId = ''): Promise<{ effectiveDeviceId: string }> {
    this.assertNotDisposed()
    const generation = ++this.generation
    this.state = 'starting'
    const stream = await this.acquire(deviceId, null)
    if (this.generation !== generation) {
      stopStreamTracks(stream)
      throw new Error('camera start cancelled')
    }
    await this.commitSource(stream, generation)
    this.enabled = true
    this.state = 'running'
    return { effectiveDeviceId: liveTrack(stream, 'video')?.getSettings?.().deviceId ?? deviceId }
  }

  async setDevice(deviceId: string): Promise<{ effectiveDeviceId: string }> {
    this.assertNotDisposed()
    if (!this.enabled) return { effectiveDeviceId: deviceId }
    const generation = ++this.generation
    this.state = 'switching'
    const previous = this.physicalStream
    let next: MediaStream | null = null
    try {
      try {
        next = await this.acquire(deviceId, previous)
      } catch (error) {
        if (!previous || !isExclusiveDeviceError(error)) throw error
        this.detachEnded(previous)
        stopStreamTracks(previous)
        this.physicalStream = null
        next = await this.acquire(deviceId, null)
      }
      if (this.generation !== generation) {
        stopStreamTracks(next)
        throw new Error('camera switch cancelled')
      }
      await this.commitSource(next, generation)
      if (previous && previous !== next) {
        this.detachEnded(previous)
        stopStreamTracks(previous)
      }
      this.state = 'running'
      return {
        effectiveDeviceId: liveTrack(next, 'video')?.getSettings?.().deviceId ?? deviceId,
      }
    } catch (error) {
      if (next && next !== this.physicalStream) stopStreamTracks(next)
      this.state = this.enabled ? 'running' : 'error'
      throw error
    }
  }

  async setEffect(effect: CameraEffect): Promise<void> {
    this.assertNotDisposed()
    this.effect = effect
    if (!this.enabled) return
    const generation = this.generation
    const source = liveTrack(this.physicalStream, 'video')
    if (!source) return
    await this.publishOutput(source, generation)
  }

  async stop(): Promise<void> {
    this.generation += 1
    this.state = 'stopping'
    this.enabled = false
    await this.releaseProcessor()
    if (this.physicalStream) this.detachEnded(this.physicalStream)
    stopStreamTracks(this.physicalStream)
    this.physicalStream = null
    if (this.processedTrack) {
      this.processedTrack.stop()
      this.processedTrack = null
    }
    replaceStreamTrack(this.outputStream, null, 'video')
    this.trackGeneration += 1
    this.state = 'idle'
  }

  async dispose(): Promise<void> {
    await this.stop()
    this.state = 'disposed'
  }

  private async acquire(deviceId: string, _previous: MediaStream | null): Promise<MediaStream> {
    const stream = await openVideoInputExact(deviceId, this.getUserMedia)
    const track = liveTrack(stream, 'video')
    if (!track) {
      stopStreamTracks(stream)
      throw new Error('camera track missing')
    }
    return stream
  }

  private async commitSource(stream: MediaStream, generation: number): Promise<void> {
    const track = liveTrack(stream, 'video')
    if (!track) throw new Error('camera track missing')
    this.physicalStream = stream
    this.bindEnded(stream)
    await this.publishOutput(track, generation)
  }

  private async publishOutput(source: MediaStreamTrack, generation: number): Promise<void> {
    if (!effectNeedsProcessing(this.effect)) {
      await this.releaseProcessor()
      if (this.processedTrack) {
        this.processedTrack.stop()
        this.processedTrack = null
      }
      replaceStreamTrack(this.outputStream, source, 'video')
      this.trackGeneration += 1
      return
    }

    replaceStreamTrack(this.outputStream, await this.placeholderTrack(), 'video')
    try {
      if (!this.processor) this.processor = await loadCameraEffectProcessor()
      if (this.effect.mode === 'image' && this.loadBackground) {
        const blob = await this.loadBackground(this.effect.backgroundId)
        if (!blob) throw new Error('background missing')
        await this.processor.setBackground?.(blob)
      }
      this.refreshQuality()
      let processed: MediaStreamTrack
      if (this.processedTrack && this.processor) {
        await this.processor.setSource(source)
        await this.processor.setEffect(this.effect)
        this.processor.setQuality(this.effectiveQuality)
        processed = this.processedTrack
      } else {
        processed = await this.processor.start(source, this.effect, this.effectiveQuality)
        this.processedTrack = processed
      }
      if (
        this.generation !== generation &&
        this.state !== 'running' &&
        this.state !== 'switching'
      ) {
        return
      }
      replaceStreamTrack(this.outputStream, processed, 'video')
      this.trackGeneration += 1
    } catch (error) {
      this.onProcessingFailed?.(error)
      replaceStreamTrack(this.outputStream, await this.placeholderTrack(), 'video')
      this.trackGeneration += 1
      throw error
    }
  }

  private async placeholderTrack(): Promise<MediaStreamTrack> {
    if (this.processedTrack && this.processedTrack.readyState !== 'ended')
      return this.processedTrack
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#1c1c20'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    const track = canvas
      .captureStream?.(QUALITY_PROFILES[this.effectiveQuality].outputFps)
      .getVideoTracks()[0]
    if (!track) throw new Error('placeholder camera track missing')
    this.processedTrack = track
    return track
  }

  private bindEnded(stream: MediaStream): void {
    const track = liveTrack(stream, 'video')
    if (!track) return
    this.endedHandler = () => {
      if (this.physicalStream !== stream) return
      this.onSourceEnded?.()
    }
    track.addEventListener('ended', this.endedHandler)
  }

  private detachEnded(stream: MediaStream): void {
    const track = stream.getVideoTracks()[0]
    if (track && this.endedHandler) track.removeEventListener('ended', this.endedHandler)
    this.endedHandler = null
  }

  private async releaseProcessor(): Promise<void> {
    if (!this.processor) return
    await this.processor.stop()
    this.processor = null
  }

  private refreshQuality(): void {
    this.effectiveQuality = clampQuality(this.quality, this.budget, this.adaptive.quality)
  }

  private assertNotDisposed(): void {
    if (this.state === 'disposed') throw new Error('camera pipeline disposed')
  }
}

export const cameraBudgetFromCeiling = budgetFromCpuCeiling
