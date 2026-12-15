<script lang="ts">
  import { L } from './translations'
  import type { SessionEndedReason } from './session/roomLogic'

  let {
    reason,
    onDismiss
  }: {
    reason: SessionEndedReason | null
    onDismiss: () => void
  } = $props()

  const title = $derived(
    reason === 'removed'
      ? L.removed_from_session()
      : reason === 'host-ended'
        ? L.host_ended_the_session()
        : L.everyone_else_has_left()
  )
</script>

{#if reason}
  <div class="session-ended">
    <div class="session-card session-ended-card">
      <h2>{title}</h2>
      <div class="session-dialog-actions">
        <button type="button" class="session-btn session-btn-accent" onclick={onDismiss}>{L.dismiss()}</button>
      </div>
    </div>
  </div>
{/if}
