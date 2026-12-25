<script lang="ts">
  import { L } from '../translations'
  import { canPreviewMime, downloadBoardBlob, formatBytes } from './boardMedia'
  import BoardMediaPreview from './BoardMediaPreview.svelte'

  let {
    hash,
    mimeType,
    name,
    size,
  }: {
    hash?: string
    mimeType?: string
    name: string
    size?: number | null
  } = $props()

  let previewOpen = $state(false)
  const previewable = $derived(Boolean(hash) && canPreviewMime(mimeType))
  const sizeLabel = $derived(typeof size === 'number' ? formatBytes(size) : '')
</script>

<div class="board-media-actions flex flex-wrap items-center gap-2">
  {#if sizeLabel}
    <span class="text-xs opacity-70">{sizeLabel}</span>
  {/if}
  {#if previewable}
    <button type="button" class="btn btn-ghost btn-xs" onclick={() => (previewOpen = true)}>
      <i class="fa-solid fa-eye"></i>
      {L.board_preview()}
    </button>
  {/if}
  {#if hash}
    <button
      type="button"
      class="btn btn-ghost btn-xs"
      onclick={() => downloadBoardBlob({ hash, mimeType, name })}
    >
      <i class="fa-solid fa-download"></i>
      {L.board_download()}
    </button>
  {/if}
</div>

<BoardMediaPreview
  open={previewOpen}
  {hash}
  {mimeType}
  {name}
  onClose={() => (previewOpen = false)}
/>
