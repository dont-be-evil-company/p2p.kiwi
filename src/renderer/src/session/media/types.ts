export type {
  CallMediaCommand,
  CallMediaCommandRequest,
  CallMediaCommandResult,
  CameraBackgroundInfo,
  EffectiveCameraQuality,
  LocalMediaErrorCode,
  LocalMediaState,
  MediaDeviceKind,
  MediaDeviceOption,
} from '../../../../shared/mediaTypes'

export type {
  CameraEffect,
  CameraEffectQuality,
  MediaSettings,
  MediaSettingsPatch,
} from '../../../../shared/mediaSettings'

export type CameraPipelineState =
  | 'idle'
  | 'starting'
  | 'running'
  | 'switching'
  | 'stopping'
  | 'error'
  | 'disposed'

export type CameraPerformanceBudget = {
  maxQuality: 'low' | 'medium' | 'high'
}

export type MediaPublishHooks = {
  publishMicrophone: (track: MediaStreamTrack | null, stream: MediaStream | null) => Promise<void>
  publishCamera: (track: MediaStreamTrack | null, stream: MediaStream | null) => Promise<void>
  persistMediaSettings: (
    patch: import('../../../../shared/mediaSettings').MediaSettingsPatch,
  ) => Promise<void>
  loadBackground: (backgroundId: string) => Promise<Blob | null>
}
