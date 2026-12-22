<script lang="ts">
  import type { LocalMediaState } from '../../../../shared/mediaTypes'
  import { L } from '../../translations'
  import MediaDeviceSelect from './MediaDeviceSelect.svelte'
  import MicrophoneLevel from './MicrophoneLevel.svelte'

  let {
    state,
    stream = null,
    onMicrophone,
    onOutput,
    onRefresh,
    onUnlockLabels,
  }: {
    state: LocalMediaState
    stream?: MediaStream | null
    onMicrophone: (deviceId: string) => void
    onOutput: (deviceId: string) => void
    onRefresh: () => void
    onUnlockLabels: () => void
  } = $props()
</script>

<div class="media-picker">
  <div class="media-picker-row">
    <span>{L.microphone_device()}</span>
    <MediaDeviceSelect
      devices={state.microphones}
      value={state.preferredMicrophoneDeviceId}
      disabled={state.switching}
      onChange={onMicrophone}
    />
  </div>
  {#if state.preferredMicrophoneDeviceId && state.preferredMicrophoneDeviceId !== state.effectiveMicrophoneDeviceId}
    <p class="media-picker-note">{L.media_effective_device()}</p>
  {/if}
  <div class="media-picker-row">
    <span>{L.microphone_level()}</span>
    <MicrophoneLevel
      {stream}
      generation={state.microphoneTrackGeneration}
      active={state.microphoneEnabled}
    />
  </div>
  <div class="media-picker-row">
    <span>{L.audio_output_device()}</span>
    <MediaDeviceSelect
      devices={state.audioOutputs}
      value={state.preferredAudioOutputDeviceId}
      disabled={state.switching || !state.outputSelectionSupported}
      onChange={onOutput}
    />
  </div>
  {#if !state.outputSelectionSupported}
    <p class="media-picker-note">{L.audio_output_unsupported()}</p>
  {/if}
  {#if state.errorMessage}
    <p class="media-picker-error">{state.errorMessage}</p>
  {/if}
  <div class="media-picker-actions">
    <button type="button" class="btn btn-ghost btn-xs" onclick={onRefresh}>{L.media_refresh_devices()}</button>
    {#if !state.labelsUnlocked}
      <button type="button" class="btn btn-ghost btn-xs" onclick={onUnlockLabels}>{L.media_unlock_labels()}</button>
    {/if}
  </div>
</div>
