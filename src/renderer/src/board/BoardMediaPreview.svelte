<script lang="ts">
  import { L } from '../translations'
  import { blobUrlFor } from './boardMedia'

  let {
    open = false,
    hash,
    mimeType,
    name,
    onClose,
  }: {
    open?: boolean
    hash?: string
    mimeType?: string
    name?: string
    onClose: () => void
  } = $props()

  const url = $derived(open ? blobUrlFor(hash, mimeType || 'application/octet-stream') : null)
</script>

{#if open}
  <dialog class="modal modal-open" aria-labelledby="board-media-preview-title">
    <div class="modal-box max-w-4xl">
      <h3 id="board-media-preview-title" class="text-lg font-bold">{name || L.board_preview()}</h3>
      <div class="board-media-preview py-3">
        {#if url && mimeType?.startsWith('image/')}
          <img src={url} alt={name || ''} />
        {:else if url && mimeType === 'application/pdf'}
          <iframe title={name || L.board_preview()} src={url}></iframe>
        {:else if url && mimeType?.startsWith('audio/')}
          <audio class="w-full" controls src={url}></audio>
        {:else if url && mimeType?.startsWith('video/')}
          <video controls src={url}><track kind="captions" /></video>
        {:else}
          <p class="opacity-70">{L.board_preview_unavailable()}</p>
        {/if}
      </div>
      <div class="modal-action">
        <button type="button" class="btn" onclick={onClose}>{L.cancel()}</button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop">
      <button type="button" onclick={onClose}>close</button>
    </form>
  </dialog>
{/if}
