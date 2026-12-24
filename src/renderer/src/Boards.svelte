<script lang="ts">
  import { onMount } from 'svelte'
  import { L } from './translations'
  import { boardState } from './board/boardState.svelte'
  import BoardWorkspace from './board/BoardWorkspace.svelte'
  import BoardTitle from './board/BoardTitle.svelte'
  import { confirmAction } from './confirmAction.svelte'
  import type { BoardSummary } from '../../shared/kiwiboard/types'

  let open = $state(false)

  onMount(async () => {
    const settings = await window.KiwiApi.getSettings()
    const identity = await window.KiwiApi.getDeviceIdentity()
    await boardState.setActor({
      id: identity.fingerprint,
      name: settings.username,
      color: settings.backgroundColor,
      foregroundColor: settings.foregroundColor,
    })
    await boardState.refreshList()
  })

  const create = async (): Promise<void> => {
    await boardState.createBoard()
    open = true
  }

  const openBoard = async (boardId: string): Promise<void> => {
    await boardState.openBoard(boardId)
    open = true
  }

  const remove = async (board: BoardSummary): Promise<void> => {
    const confirmed = await confirmAction({
      message: L.board_delete_board_confirm({ title: board.title }),
      confirmLabel: L.board_delete(),
      cancelLabel: L.cancel(),
      danger: true,
    })
    if (!confirmed) return
    await window.KiwiApi.boards?.delete(board.boardId)
    if (boardState.engine?.board.boardId === board.boardId) await boardState.closeBoard()
    await boardState.refreshList()
    open = false
  }
</script>

<div class="boards-page flex min-h-0 flex-1 flex-col">
  {#if open && boardState.board}
    <div class="flex items-center gap-2 border-b border-base-300 bg-base-100 px-4 py-2">
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        onclick={async () => {
          open = false
          await boardState.refreshList()
        }}
      >
        <i class="fa-solid fa-arrow-left"></i>
        {L.boards()}
      </button>
      <div class="min-w-0 max-w-md flex-1">
        <BoardTitle />
      </div>
      <button
        type="button"
        class="btn btn-sm ml-auto"
        onclick={() => window.KiwiApi.boards?.export(boardState.board!.boardId)}
      >
        <i class="fa-solid fa-file-export"></i>
        {L.board_export()}
      </button>
    </div>
    <BoardWorkspace />
  {:else}
    <div class="container mx-auto p-5">
      <h1 class="mb-4 text-3xl font-bold">{L.boards()}</h1>
      <div class="mb-6 flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary" onclick={create}>
          <i class="fa-solid fa-plus"></i>
          {L.board_new()}
        </button>
        <button
          type="button"
          class="btn"
          onclick={async () => {
            const identity = await window.KiwiApi.getDeviceIdentity()
            await window.KiwiApi.boards?.import(identity.fingerprint)
            await boardState.refreshList()
          }}
        >
          <i class="fa-solid fa-file-import"></i>
          {L.board_import()}
        </button>
      </div>
      {#if boardState.boards.length === 0}
        <div class="card bg-base-200">
          <div class="card-body items-center text-center">
            <i class="fa-solid fa-people-carry-box text-3xl opacity-50"></i>
            <p>{L.board_empty()}</p>
          </div>
        </div>
      {:else}
        <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {#each boardState.boards as board (board.boardId)}
            <div class="card bg-base-200 shadow-sm transition hover:shadow-md">
              <div class="card-body gap-3 p-4">
                <button type="button" class="flex items-start gap-3 text-left" onclick={() => openBoard(board.boardId)}>
                  <div class="rounded-box bg-base-300 p-3">
                    <i class="fa-solid fa-chalkboard text-lg"></i>
                  </div>
                  <div class="min-w-0 flex-1">
                    <h2 class="card-title truncate text-base">{board.title}</h2>
                    <p class="text-sm opacity-70">{new Date(board.lastModifiedAt).toLocaleString()}</p>
                  </div>
                </button>
                <div class="card-actions justify-end">
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm text-error"
                    onclick={() => remove(board)}
                  >
                    <i class="fa-solid fa-trash"></i>
                    {L.board_delete()}
                  </button>
                  <button type="button" class="btn btn-primary btn-sm" onclick={() => openBoard(board.boardId)}>
                    <i class="fa-solid fa-folder-open"></i>
                    {L.board_open()}
                  </button>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>
