<script lang="ts">
  import AudioVisualizer from '../../AudioVisualizer.svelte'

  let {
    stream = null,
    generation = 0,
    active = false,
  }: {
    stream?: MediaStream | null
    generation?: number
    active?: boolean
  } = $props()
</script>

{#if active && stream}
  {#key generation}
    <AudioVisualizer {stream} {generation} />
  {/key}
{/if}
