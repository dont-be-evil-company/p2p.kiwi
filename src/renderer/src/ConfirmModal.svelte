<script lang="ts">
  import { confirmActionState } from './confirmAction.svelte'

  const current = $derived(confirmActionState.current)

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!current) return
    if (event.key === 'Escape') {
      event.preventDefault()
      confirmActionState.answer(false)
    }
  }
</script>

<svelte:window onkeydown={onKeyDown} />

{#if current}
  <dialog class="modal modal-open" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-message">
    <div class="modal-box">
      {#if current.title}
        <h3 id="confirm-modal-title" class="text-lg font-bold">{current.title}</h3>
      {:else}
        <h3 id="confirm-modal-title" class="sr-only">{current.confirmLabel}</h3>
      {/if}
      <p id="confirm-modal-message" class="py-3">{current.message}</p>
      <div class="modal-action">
        <button type="button" class="btn" onclick={() => confirmActionState.answer(false)}>
          {current.cancelLabel}
        </button>
        <button
          type="button"
          class="btn {current.danger ? 'btn-error' : 'btn-primary'}"
          onclick={() => confirmActionState.answer(true)}
        >
          {current.confirmLabel}
        </button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop">
      <button type="button" onclick={() => confirmActionState.answer(false)}>close</button>
    </form>
  </dialog>
{/if}
