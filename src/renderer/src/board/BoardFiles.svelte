<script lang="ts">
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import type { FileDot } from '../../../shared/kiwiboard/types'
  import { isLinked } from '../../../shared/kiwiboard/links'
  import { blobUrlFor, fileSize } from './boardMedia'
  import { confirmAction } from '../confirmAction.svelte'
  import BoardMediaActions from './BoardMediaActions.svelte'

  const files = $derived(
    boardState.board
      ? (Object.values(boardState.board.dots).filter((dot): dot is FileDot => dot.kind === 'file'))
      : [],
  )

  const upload = async (evt: Event): Promise<void> => {
    const input = evt.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file || !boardState.engine) return
    const bytes = new Uint8Array(await file.arrayBuffer())
    const added = await boardState.engine.addFile({
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      bytes,
      title: file.name,
    })
    boardState.selectedDotId = added.id
    input.value = ''
  }

  const iconFor = (file: FileDot): string => {
    if (file.mimeType.startsWith('image/')) return 'fa-image'
    if (file.mimeType.startsWith('audio/')) return 'fa-music'
    if (file.mimeType.startsWith('video/')) return 'fa-film'
    if (file.mimeType === 'application/pdf') return 'fa-file-pdf'
    return 'fa-file'
  }

  const remove = async (file: FileDot): Promise<void> => {
    const confirmed = await confirmAction({
      message: L.board_delete_file_confirm({ name: file.title || file.name }),
      confirmLabel: L.board_delete(),
      cancelLabel: L.cancel(),
      danger: true,
    })
    if (!confirmed) return
    boardState.deleteDot(file.id)
  }
</script>

<div class="board-files flex flex-col gap-4 p-4">
  <div class="flex items-center justify-between gap-3">
    <h2 class="text-lg font-semibold">
      <i class="fa-solid fa-folder-open mr-2"></i>
      {L.board_files()}
    </h2>
    <label class="btn btn-primary btn-sm">
      <i class="fa-solid fa-upload"></i>
      {L.board_upload()}
      <input type="file" hidden onchange={upload} />
    </label>
  </div>
  {#if files.length === 0}
    <div class="card bg-base-100">
      <div class="card-body items-center text-center opacity-70">
        <i class="fa-solid fa-box-open text-2xl"></i>
        <p>{L.board_upload()}</p>
      </div>
    </div>
  {:else}
    <div class="grid gap-3 md:grid-cols-2">
      {#each files as file (file.id)}
        {@const url = blobUrlFor(file.blobHash, file.mimeType)}
        <article
          data-dot-id={file.id}
          class="card bg-base-100 shadow-sm {boardState.board && isLinked(boardState.board, file.id)
            ? 'outline outline-warning'
            : ''}"
        >
          <div class="card-body gap-3 p-4">
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 text-left font-medium"
                onclick={() => (boardState.selectedDotId = file.id)}
              >
                <i class="fa-solid {iconFor(file)}"></i>
                <span class="truncate">{file.title || file.name}</span>
                {#if boardState.board && isLinked(boardState.board, file.id)}
                  <i class="fa-solid fa-link ml-auto text-warning"></i>
                {/if}
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-xs text-error"
                title={L.board_delete()}
                aria-label={L.board_delete()}
                onclick={() => remove(file)}
              >
                <i class="fa-solid fa-trash"></i>
              </button>
            </div>
            {#if file.mimeType.startsWith('image/') && url}
              <img src={url} alt={file.name} />
            {:else if file.mimeType === 'application/pdf' && url}
              <iframe title={file.name} src={url}></iframe>
            {:else if file.mimeType.startsWith('audio/') && url}
              <audio class="w-full" controls src={url}></audio>
            {:else if file.mimeType.startsWith('video/') && url}
              <video controls src={url}><track kind="captions" /></video>
            {/if}
            <BoardMediaActions
              hash={file.blobHash}
              mimeType={file.mimeType}
              name={file.name}
              size={fileSize(file)}
            />
            {#if file.conflictHashes?.length}
              <div class="alert alert-warning text-sm">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <span>{L.board_conflict()}</span>
              </div>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  {/if}
</div>
