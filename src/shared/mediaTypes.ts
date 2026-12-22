import type { CameraEffect, CameraEffectQuality } from './mediaSettings'

export type MediaDeviceKind = 'videoinput' | 'audioinput' | 'audiooutput'

export type MediaDeviceOption = {
  deviceId: string
  kind: MediaDeviceKind
  label: string
  groupId: string
  isDefault: boolean
  available: boolean
}

export type EffectiveCameraQuality = Exclude<CameraEffectQuality, 'auto'>

export type CameraBackgroundInfo = {
  id: string
  name: string
}

export type LocalMediaErrorCode =
  | 'camera-unavailable'
  | 'microphone-unavailable'
  | 'audio-output-unavailable'
  | 'audio-output-unsupported'
  | 'camera-switch-failed'
  | 'microphone-switch-failed'
  | 'audio-output-switch-failed'
  | 'camera-effect-failed'
  | 'background-missing'
  | 'settings-persist-failed'
  | 'permission-needed'

export type LocalMediaState = {
  cameras: MediaDeviceOption[]
  microphones: MediaDeviceOption[]
  audioOutputs: MediaDeviceOption[]
  preferredCameraDeviceId: string
  preferredMicrophoneDeviceId: string
  preferredAudioOutputDeviceId: string
  effectiveCameraDeviceId: string
  effectiveMicrophoneDeviceId: string
  effectiveAudioOutputDeviceId: string
  cameraEnabled: boolean
  microphoneEnabled: boolean
  hasAudioInput: boolean
  hasVideoInput: boolean
  cameraEffect: CameraEffect
  cameraEffectQuality: CameraEffectQuality
  effectiveCameraEffectQuality: EffectiveCameraQuality
  switching: boolean
  outputSelectionSupported: boolean
  labelsUnlocked: boolean
  error: LocalMediaErrorCode | null
  errorMessage: string | null
  microphoneTrackGeneration: number
  cameraTrackGeneration: number
  backgrounds: CameraBackgroundInfo[]
  sessionGeneration: number
}

export type CallMediaCommand =
  | { type: 'refresh-devices' }
  | { type: 'unlock-labels' }
  | { type: 'set-camera'; deviceId: string }
  | { type: 'set-microphone'; deviceId: string }
  | { type: 'set-audio-output'; deviceId: string }
  | { type: 'set-camera-enabled'; enabled: boolean }
  | { type: 'set-microphone-enabled'; enabled: boolean }
  | { type: 'set-camera-effect'; effect: CameraEffect }
  | { type: 'set-camera-quality'; quality: CameraEffectQuality }
  | { type: 'import-background' }
  | { type: 'delete-background'; backgroundId: string; replacement?: CameraEffect }

export type CallMediaCommandRequest = {
  requestId: string
  sessionGeneration: number
  command: CallMediaCommand
}

export type CallMediaCommandResult = {
  requestId: string
  ok: boolean
  error?: string
  state: LocalMediaState
}

export const emptyLocalMediaState = (sessionGeneration = 0): LocalMediaState => ({
  cameras: [],
  microphones: [],
  audioOutputs: [],
  preferredCameraDeviceId: '',
  preferredMicrophoneDeviceId: '',
  preferredAudioOutputDeviceId: '',
  effectiveCameraDeviceId: '',
  effectiveMicrophoneDeviceId: '',
  effectiveAudioOutputDeviceId: '',
  cameraEnabled: false,
  microphoneEnabled: false,
  hasAudioInput: false,
  hasVideoInput: false,
  cameraEffect: { mode: 'none' },
  cameraEffectQuality: 'auto',
  effectiveCameraEffectQuality: 'medium',
  switching: false,
  outputSelectionSupported: false,
  labelsUnlocked: false,
  error: null,
  errorMessage: null,
  microphoneTrackGeneration: 0,
  cameraTrackGeneration: 0,
  backgrounds: [],
  sessionGeneration,
})
