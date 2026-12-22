<script lang="ts">
  import type { CameraEffect, CameraEffectQuality } from '../../../../shared/mediaSettings'
  import type { CameraBackgroundInfo } from '../../../../shared/mediaTypes'
  import { L } from '../../translations'

  let {
    effect,
    quality,
    backgrounds = [],
    disabled = false,
    onEffect,
    onQuality,
    onImport,
    onDelete,
  }: {
    effect: CameraEffect
    quality: CameraEffectQuality
    backgrounds?: CameraBackgroundInfo[]
    disabled?: boolean
    onEffect: (effect: CameraEffect) => void
    onQuality: (quality: CameraEffectQuality) => void
    onImport: () => void
    onDelete: (backgroundId: string) => void
  } = $props()

  const selected = $derived(
    effect.mode === 'none'
      ? 'none'
      : effect.mode === 'blur'
        ? effect.strength
        : `image:${effect.backgroundId}`,
  )
</script>

<div class="media-picker">
  <div class="media-picker-row">
    <span>{L.camera_background()}</span>
    <select
      class="select w-full"
      {disabled}
      value={selected}
      onchange={(event) => {
        const value = (event.currentTarget as HTMLSelectElement).value
        if (value === 'none') onEffect({ mode: 'none' })
        else if (value === 'soft' || value === 'strong') onEffect({ mode: 'blur', strength: value })
        else if (value.startsWith('image:')) onEffect({ mode: 'image', backgroundId: value.slice(6) })
      }}
    >
      <option value="none">{L.camera_background_none()}</option>
      <option value="soft">{L.camera_background_soft()}</option>
      <option value="strong">{L.camera_background_strong()}</option>
      {#each backgrounds as background (background.id)}
        <option value={`image:${background.id}`}>{background.name}</option>
      {/each}
    </select>
  </div>
  <div class="media-picker-row">
    <span>{L.camera_effect_quality()}</span>
    <select
      class="select w-full"
      {disabled}
      value={quality}
      onchange={(event) => onQuality((event.currentTarget as HTMLSelectElement).value as CameraEffectQuality)}
    >
      <option value="auto">{L.camera_effect_quality_auto()}</option>
      <option value="low">{L.camera_effect_quality_low()}</option>
      <option value="medium">{L.camera_effect_quality_medium()}</option>
      <option value="high">{L.camera_effect_quality_high()}</option>
    </select>
  </div>
  <p class="media-picker-note">{L.camera_background_privacy()}</p>
  <div class="media-picker-actions">
    <button type="button" class="btn btn-ghost btn-xs" {disabled} onclick={onImport}>{L.camera_background_import()}</button>
    {#if effect.mode === 'image'}
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        {disabled}
        onclick={() => onDelete(effect.backgroundId)}
      >
        {L.camera_background_remove()}
      </button>
    {/if}
  </div>
</div>
