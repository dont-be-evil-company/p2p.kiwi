<script lang="ts">
  import { onMount } from 'svelte'
  import type { UpdateState } from '../../shared/updates'
  import { L } from './translations'
  import { updateStatusText } from './updateText'

  let updateState = $state<UpdateState | null>(null)

  onMount(() => {
    void window.KiwiApi.getUpdateState().then((next) => (updateState = next))
    return window.KiwiApi.onUpdateState((next) => (updateState = next))
  })

  const ready = $derived(updateState?.status === 'downloaded' && updateState.version)
</script>

{#if ready}
  <div
    class="bg-info text-info-content flex items-center justify-between gap-3 px-4 py-2 text-sm"
    role="status"
  >
    <span>{updateStatusText(updateState)}</span>
    <button type="button" class="btn btn-sm" onclick={() => void window.KiwiApi.quitAndInstall()}>
      {L.update_restart()}
    </button>
  </div>
{/if}
