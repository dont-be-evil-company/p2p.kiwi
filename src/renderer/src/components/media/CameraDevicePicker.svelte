<script lang="ts">
  import type { CameraEffect, CameraEffectQuality } from '../../../../shared/mediaSettings'
  import type { LocalMediaState } from '../../../../shared/mediaTypes'
  import { L } from '../../translations'
  import MediaDeviceSelect from './MediaDeviceSelect.svelte'
  import CameraEffectsPicker from './CameraEffectsPicker.svelte'

  let {
    state,
    onCamera,
    onEffect,
    onQuality,
    onImport,
    onDelete,
    onRefresh,
    onUnlockLabels,
  }: {
    state: LocalMediaState
    onCamera: (deviceId: string) => void
    onEffect: (effect: CameraEffect) => void
    onQuality: (quality: CameraEffectQuality) => void
    onImport: () => void
    onDelete: (backgroundId: string) => void
    onRefresh: () => void
    onUnlockLabels: () => void
  } = $props()
</script>

<div class="media-picker">
  <div class="media-picker-row">
    <span>{L.camera_device()}</span>
    <MediaDeviceSelect
      devices={state.cameras}
      value={state.preferredCameraDeviceId}
      disabled={state.switching}
      onChange={onCamera}
    />
  </div>
  <CameraEffectsPicker
    effect={state.cameraEffect}
    quality={state.cameraEffectQuality}
    backgrounds={state.backgrounds}
    disabled={state.switching}
    {onEffect}
    {onQuality}
    {onImport}
    {onDelete}
  />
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
