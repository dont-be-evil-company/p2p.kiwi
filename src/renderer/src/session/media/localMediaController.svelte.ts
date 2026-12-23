import {
  DEFAULT_MEDIA_SETTINGS,
  mediaSettingsFromUnknown,
  type CameraEffect,
  type CameraEffectQuality,
  type MediaSettings,
  type MediaSettingsPatch,
} from '../../../../shared/mediaSettings'
import {
  emptyLocalMediaState,
  type CameraBackgroundInfo,
  type LocalMediaErrorCode,
  type LocalMediaState,
} from '../../../../shared/mediaTypes'
import { CameraPipeline, cameraBudgetFromCeiling } from './cameraPipeline'
import { AudioOutputManager } from './audioOutputManager'
import { MediaDeviceManager } from './mediaDeviceManager'
import { MicrophonePipeline } from './microphonePipeline'
import type { CameraPerformanceBudget, MediaPublishHooks } from './types'
import type { CpuCeiling } from '../adaptive/types'
import { cloneForIpc } from '../../Utils'

export class LocalMediaController {
  state = $state<LocalMediaState>(emptyLocalMediaState())
  readonly microphone: MicrophonePipeline
  readonly camera: CameraPipeline
  readonly devices: MediaDeviceManager
  readonly outputs: AudioOutputManager
  private settings: MediaSettings = { ...DEFAULT_MEDIA_SETTINGS }
  private microphoneWanted = true
  private cameraQueue: Promise<unknown> = Promise.resolve()
  private microphoneQueue: Promise<unknown> = Promise.resolve()
  private outputQueue: Promise<unknown> = Promise.resolve()
  private generation = 0
  private disposed = false
  private persistFailed = false
  onStateChange: ((state: LocalMediaState) => void) | null = null
  onMicrophoneRebound: (() => void) | null = null

  constructor(private readonly hooks: MediaPublishHooks) {
    this.microphone = new MicrophonePipeline()
    this.camera = new CameraPipeline()
    this.devices = new MediaDeviceManager()
    this.outputs = new AudioOutputManager()
    this.camera.loadBackground = hooks.loadBackground
    this.camera.onSourceEnded = () => {
      void this.handleCameraEnded()
    }
    this.camera.onProcessingFailed = (error) => {
      this.setError('camera-effect-failed', error)
    }
    this.devices.onChange((snapshot) => {
      void this.handleDeviceChange(snapshot)
    })
  }

  snapshot(): LocalMediaState {
    return this.state
  }

  async initialize(settings: MediaSettings, microphoneEnabled: boolean): Promise<void> {
    this.disposed = false
    this.generation += 1
    const generation = this.generation
    this.settings = mediaSettingsFromUnknown(settings)
    this.microphoneWanted = microphoneEnabled
    this.devices.start()
    await this.devices.refresh()
    if (generation !== this.generation) return
    try {
      const opened = await this.microphone.start(this.settings.microphoneDeviceId, 'startup')
      this.microphone.setUserEnabled(microphoneEnabled)
      this.microphone.setE2eeReady(true)
      await this.hooks.publishMicrophone(this.microphone.getTrack(), this.microphone.outputStream)
      this.state = {
        ...this.state,
        hasAudioInput: true,
        effectiveMicrophoneDeviceId: opened.effectiveDeviceId,
        microphoneEnabled,
      }
    } catch (error) {
      this.microphone.setUserEnabled(microphoneEnabled)
      this.setError('microphone-unavailable', error)
      this.state = { ...this.state, hasAudioInput: false, microphoneEnabled: false }
    }
    try {
      await this.outputs.setDevice(this.settings.audioOutputDeviceId)
    } catch (error) {
      this.setError(
        this.outputs.isSupported() ? 'audio-output-unavailable' : 'audio-output-unsupported',
        error,
      )
      await this.outputs.recoverDefault()
    }
    this.publishState()
  }

  async refreshDevices(): Promise<void> {
    await this.devices.refresh()
    this.publishState()
  }

  async unlockLabels(): Promise<void> {
    await this.devices.unlockLabels((constraints) =>
      navigator.mediaDevices.getUserMedia(constraints),
    )
    this.publishState()
  }

  setCameraEffectPreference(effect: CameraEffect): void {
    this.settings = { ...this.settings, cameraEffect: effect }
    this.publishState()
  }

  async setCameraDevice(deviceId: string): Promise<void> {
    await this.enqueue('camera', async () => {
      const previous = this.settings.cameraDeviceId
      this.settings = { ...this.settings, cameraDeviceId: deviceId }
      if (!this.camera.isEnabled()) {
        await this.persist({ cameraDeviceId: deviceId })
        this.publishState()
        return
      }
      try {
        const switched = await this.camera.setDevice(deviceId)
        await this.hooks.publishCamera(this.camera.getOutputTrack(), this.camera.outputStream)
        await this.persist({ cameraDeviceId: deviceId })
        this.state = { ...this.state, effectiveCameraDeviceId: switched.effectiveDeviceId }
        this.publishState()
      } catch (error) {
        this.settings = { ...this.settings, cameraDeviceId: previous }
        this.setError('camera-switch-failed', error)
        throw error
      }
    })
  }

  async setMicrophoneDevice(deviceId: string): Promise<void> {
    await this.enqueue('microphone', async () => {
      const previous = this.settings.microphoneDeviceId
      try {
        if (!this.microphone.getTrack()) {
          const opened = await this.microphone.start(deviceId, 'strict')
          this.microphone.setUserEnabled(this.microphoneWanted)
          await this.hooks.publishMicrophone(
            this.microphone.getTrack(),
            this.microphone.outputStream,
          )
          this.state = {
            ...this.state,
            hasAudioInput: true,
            effectiveMicrophoneDeviceId: opened.effectiveDeviceId,
          }
        } else {
          const switched = await this.microphone.switchDevice(deviceId)
          await this.hooks.publishMicrophone(
            this.microphone.getTrack(),
            this.microphone.outputStream,
          )
          this.state = { ...this.state, effectiveMicrophoneDeviceId: switched.effectiveDeviceId }
        }
        this.settings = { ...this.settings, microphoneDeviceId: deviceId }
        await this.persist({ microphoneDeviceId: deviceId })
        this.onMicrophoneRebound?.()
        this.publishState()
      } catch (error) {
        this.settings = { ...this.settings, microphoneDeviceId: previous }
        this.setError('microphone-switch-failed', error)
        throw error
      }
    })
  }

  async setAudioOutputDevice(deviceId: string): Promise<void> {
    await this.enqueue('output', async () => {
      const previous = this.settings.audioOutputDeviceId
      try {
        await this.outputs.setDevice(deviceId)
        this.settings = { ...this.settings, audioOutputDeviceId: deviceId }
        await this.persist({ audioOutputDeviceId: deviceId })
        this.state = { ...this.state, effectiveAudioOutputDeviceId: deviceId }
        this.publishState()
      } catch (error) {
        this.settings = { ...this.settings, audioOutputDeviceId: previous }
        this.setError(
          this.outputs.isSupported() ? 'audio-output-switch-failed' : 'audio-output-unsupported',
          error,
        )
        throw error
      }
    })
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    await this.enqueue('camera', async () => {
      if (enabled) {
        await this.camera.start(this.settings.cameraDeviceId)
        await this.camera.setEffect(this.settings.cameraEffect)
        this.camera.setQuality(this.settings.cameraEffectQuality)
        await this.hooks.publishCamera(this.camera.getOutputTrack(), this.camera.outputStream)
      } else {
        await this.hooks.publishCamera(null, null)
        await this.camera.stop()
      }
      this.publishState()
    })
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    this.microphoneWanted = enabled
    this.microphone.setUserEnabled(enabled)
    this.publishState()
  }

  async setCameraEffect(effect: CameraEffect): Promise<void> {
    await this.enqueue('camera', async () => {
      const previous = this.settings.cameraEffect
      this.settings = { ...this.settings, cameraEffect: effect }
      try {
        if (this.camera.isEnabled()) {
          await this.camera.setEffect(effect)
          await this.hooks.publishCamera(this.camera.getOutputTrack(), this.camera.outputStream)
        }
        await this.persist({ cameraEffect: effect })
        this.publishState()
      } catch (error) {
        this.settings = { ...this.settings, cameraEffect: previous }
        try {
          if (this.camera.isEnabled()) {
            await this.camera.setEffect(previous)
            await this.hooks.publishCamera(this.camera.getOutputTrack(), this.camera.outputStream)
          }
        } catch {
          // The pipeline already restored the live camera when processing failed.
        }
        this.setError('camera-effect-failed', error)
        throw error
      }
    })
  }

  async setCameraEffectQuality(quality: CameraEffectQuality): Promise<void> {
    this.settings = { ...this.settings, cameraEffectQuality: quality }
    this.camera.setQuality(quality)
    await this.persist({ cameraEffectQuality: quality })
    this.publishState()
  }

  setPerformanceBudget(ceiling: CpuCeiling | undefined): void {
    const previous = this.camera.effectiveQuality
    const budget: CameraPerformanceBudget = { maxQuality: cameraBudgetFromCeiling(ceiling) }
    this.camera.setPerformanceBudget(budget)
    if (this.camera.effectiveQuality !== previous) this.publishState()
  }

  setE2eeReady(ready: boolean): void {
    this.microphone.setE2eeReady(ready)
    this.publishState()
  }

  setBackgrounds(backgrounds: CameraBackgroundInfo[]): void {
    this.state = { ...this.state, backgrounds }
    this.publishState()
  }

  applyRemoteSettings(settings: MediaSettings): void {
    this.settings = mediaSettingsFromUnknown(settings)
    this.publishState()
  }

  logicalMicrophoneStream(): MediaStream {
    return this.microphone.outputStream
  }

  logicalCameraStream(): MediaStream {
    return this.camera.outputStream
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.generation += 1
    this.devices.dispose()
    this.outputs.dispose()
    this.microphone.dispose()
    await this.camera.dispose()
    this.state = emptyLocalMediaState(this.generation)
  }

  private async persist(patch: MediaSettingsPatch): Promise<void> {
    try {
      await this.hooks.persistMediaSettings(cloneForIpc(patch))
      this.persistFailed = false
    } catch (error) {
      this.persistFailed = true
      this.setError('settings-persist-failed', error)
    }
  }

  private async handleCameraEnded(): Promise<void> {
    await this.hooks.publishCamera(null, null)
    await this.camera.stop()
    this.setError('camera-unavailable', new Error('camera disconnected'))
    this.publishState()
  }

  private async handleDeviceChange(snapshot = this.devices.snapshot()): Promise<void> {
    if (
      this.settings.audioOutputDeviceId &&
      !snapshot.audioOutputs.some((device) => device.deviceId === this.settings.audioOutputDeviceId)
    ) {
      await this.outputs.recoverDefault()
      this.setError('audio-output-unavailable', new Error('audio output disconnected'))
    }
    if (
      this.camera.isEnabled() &&
      this.settings.cameraDeviceId &&
      !snapshot.cameras.some((device) => device.deviceId === this.settings.cameraDeviceId)
    ) {
      await this.handleCameraEnded()
    }
    if (
      this.microphone.getTrack() &&
      this.settings.microphoneDeviceId &&
      !snapshot.microphones.some((device) => device.deviceId === this.settings.microphoneDeviceId)
    ) {
      this.microphone.handleEnded()
      await this.hooks.publishMicrophone(null, this.microphone.outputStream)
      this.setError('microphone-unavailable', new Error('microphone disconnected'))
    }
    this.publishState()
  }

  private publishState(): void {
    const devices = this.devices.snapshot()
    this.state = {
      cameras: this.devices.withPreference(
        'videoinput',
        this.settings.cameraDeviceId,
        this.state.effectiveCameraDeviceId,
      ),
      microphones: this.devices.withPreference(
        'audioinput',
        this.settings.microphoneDeviceId,
        this.state.effectiveMicrophoneDeviceId,
      ),
      audioOutputs: this.devices.withPreference(
        'audiooutput',
        this.settings.audioOutputDeviceId,
        this.state.effectiveAudioOutputDeviceId,
      ),
      preferredCameraDeviceId: this.settings.cameraDeviceId,
      preferredMicrophoneDeviceId: this.settings.microphoneDeviceId,
      preferredAudioOutputDeviceId: this.settings.audioOutputDeviceId,
      effectiveCameraDeviceId: this.state.effectiveCameraDeviceId,
      effectiveMicrophoneDeviceId: this.state.effectiveMicrophoneDeviceId,
      effectiveAudioOutputDeviceId: this.outputs.currentDeviceId(),
      cameraEnabled: this.camera.isEnabled(),
      microphoneEnabled: this.microphoneWanted && Boolean(this.microphone.getTrack()),
      hasAudioInput: Boolean(this.microphone.getTrack()),
      hasVideoInput: devices.cameras.length > 1,
      cameraEffect: this.settings.cameraEffect,
      cameraEffectQuality: this.settings.cameraEffectQuality,
      effectiveCameraEffectQuality: this.camera.effectiveQuality,
      switching: this.camera.state === 'switching' || this.camera.state === 'starting',
      outputSelectionSupported: this.outputs.isSupported(),
      labelsUnlocked: devices.labelsUnlocked,
      error: this.state.error,
      errorMessage: this.state.errorMessage,
      microphoneTrackGeneration: this.microphone.trackGeneration,
      cameraTrackGeneration: this.camera.trackGeneration,
      backgrounds: this.state.backgrounds,
      sessionGeneration: this.generation,
    }
    this.onStateChange?.(this.state)
  }

  private setError(code: LocalMediaErrorCode, error: unknown): void {
    this.state = {
      ...this.state,
      error: code,
      errorMessage: error instanceof Error ? error.message : String(error),
    }
  }

  private enqueue(
    kind: 'camera' | 'microphone' | 'output',
    task: () => Promise<void>,
  ): Promise<void> {
    const generation = this.generation
    const run = async (): Promise<void> => {
      if (this.disposed || generation !== this.generation) return
      this.state = {
        ...this.state,
        switching: true,
        error: this.persistFailed ? this.state.error : null,
      }
      try {
        await task()
      } finally {
        if (!this.disposed && generation === this.generation) {
          this.state = { ...this.state, switching: false }
          this.publishState()
        }
      }
    }
    if (kind === 'camera') {
      this.cameraQueue = this.cameraQueue.then(run, run)
      return this.cameraQueue.then(() => undefined)
    }
    if (kind === 'microphone') {
      this.microphoneQueue = this.microphoneQueue.then(run, run)
      return this.microphoneQueue.then(() => undefined)
    }
    this.outputQueue = this.outputQueue.then(run, run)
    return this.outputQueue.then(() => undefined)
  }
}
