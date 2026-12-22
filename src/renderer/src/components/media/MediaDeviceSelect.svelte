<script lang="ts">
  import type { MediaDeviceOption } from '../../../../shared/mediaTypes'
  import { L } from '../../translations'

  let {
    devices = [],
    value = '',
    disabled = false,
    unavailableLabel = '',
    onChange,
  }: {
    devices?: MediaDeviceOption[]
    value?: string
    disabled?: boolean
    unavailableLabel?: string
    onChange: (deviceId: string) => void
  } = $props()
</script>

<select
  class="select w-full"
  {disabled}
  value={value}
  onchange={(event) => onChange((event.currentTarget as HTMLSelectElement).value)}
>
  {#each devices as device, index (device.deviceId || `default-${index}`)}
    <option value={device.deviceId}>
      {device.deviceId === ''
        ? L.default_media_device()
        : device.label || `${unavailableLabel} ${index}`}
      {#if !device.available}
        ({L.media_device_unavailable()})
      {/if}
    </option>
  {/each}
</select>
