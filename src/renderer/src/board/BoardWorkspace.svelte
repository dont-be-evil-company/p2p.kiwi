<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import BoardCanvas from './BoardCanvas.svelte'
  import BoardDoc from './BoardDoc.svelte'
  import BoardFiles from './BoardFiles.svelte'
  import BoardChat from './BoardChat.svelte'
  import BoardInspector from './BoardInspector.svelte'
  import BoardHistory from './BoardHistory.svelte'
  import { isLinked } from '../../../shared/kiwiboard/links'
  import BoardTitle from './BoardTitle.svelte'
  import { runDotFlash } from './flash'

  let { compact = false, onBack }: { compact?: boolean; onBack?: () => void } = $props()
  let pane = $state<'history' | 'work'>('work')

  const dotsOf = (kind: string) =>
    boardState.board ? Object.values(boardState.board.dots).filter((dot) => dot.kind === kind) : []

  const active = $derived(boardState.board && boardState.selectedId ? boardState.board.dots[boardState.selectedId] : null)

  onMount(() => {
    void boardState.refreshList()
  })

  $effect(() => {
    void boardState.workNonce
    if (boardState.workNonce) pane = 'work'
  })

  $effect(() => {
    const id = boardState.flashDotId
    const nonce = boardState.flashNonce
    if (!id || !nonce) return
    untrack(() => {
      void runDotFlash(id, nonce)
    })
  })

  const add = (kind: 'canvas' | 'doc' | 'chat'): void => {
    if (!boardState.engine) return
    const created =
      kind === 'canvas'
        ? boardState.engine.createCanvas()
        : kind === 'doc'
          ? boardState.engine.createDoc()
          : boardState.engine.createChat()
    boardState.selectedId = created.id
    boardState.selectedDotId = created.id
    pane = 'work'
  }

  const selectDot = (id: string): void => {
    boardState.selectedId = id
    boardState.selectedDotId = id
    pane = 'work'
  }
</script>

<div class="board-workspace" class:is-compact={compact}>
  <aside class="board-nav flex flex-col gap-3 border-r border-base-300 bg-base-100 p-3">
    {#if compact}
      <BoardTitle compact />
      {#if onBack}
        <button type="button" class="btn btn-sm btn-ghost justify-start" onclick={onBack}>
          <i class="fa-solid fa-phone"></i>
          {L.board_back_to_call()}
        </button>
      {/if}
    {/if}
    <ul class="menu menu-sm w-full gap-1 p-0">
      <li class="menu-title flex-row items-center justify-between px-2">
        <span><i class="fa-solid fa-chalkboard mr-2"></i>{L.board_canvases()}</span>
        <button type="button" class="btn btn-ghost btn-xs btn-square" onclick={() => add('canvas')} aria-label={L.board_canvases()}>
          <i class="fa-solid fa-plus"></i>
        </button>
      </li>
      {#each dotsOf('canvas') as canvas (canvas.id)}
        <li>
          <button
            type="button"
            data-dot-id={canvas.id}
            class:menu-active={pane === 'work' && boardState.selectedId === canvas.id}
            class:outline={boardState.board && isLinked(boardState.board, canvas.id)}
            class:outline-warning={boardState.board && isLinked(boardState.board, canvas.id)}
            onclick={() => selectDot(canvas.id)}
          >
            <i class="fa-solid fa-vector-square"></i>
            {canvas.kind === 'canvas' ? canvas.title : canvas.id}
            {#if boardState.board && isLinked(boardState.board, canvas.id)}
              <i class="fa-solid fa-link ml-auto text-warning"></i>
            {/if}
          </button>
        </li>
      {/each}
      <li class="menu-title flex-row items-center justify-between px-2">
        <span><i class="fa-solid fa-file-lines mr-2"></i>{L.board_docs()}</span>
        <button type="button" class="btn btn-ghost btn-xs btn-square" onclick={() => add('doc')} aria-label={L.board_docs()}>
          <i class="fa-solid fa-plus"></i>
        </button>
      </li>
      {#each dotsOf('doc') as doc (doc.id)}
        <li>
          <button
            type="button"
            data-dot-id={doc.id}
            class:menu-active={pane === 'work' && boardState.selectedId === doc.id}
            onclick={() => selectDot(doc.id)}
          >
            <i class="fa-solid fa-file-lines"></i>
            {doc.kind === 'doc' ? doc.title : doc.id}
            {#if boardState.board && isLinked(boardState.board, doc.id)}
              <i class="fa-solid fa-link ml-auto text-warning"></i>
            {/if}
          </button>
        </li>
      {/each}
      <li class="menu-title px-2">
        <span><i class="fa-solid fa-folder-open mr-2"></i>{L.board_files()}</span>
      </li>
      <li>
        <button
          type="button"
          class:menu-active={pane === 'work' && boardState.selectedId === 'files'}
          onclick={() => {
            boardState.selectedId = 'files'
            boardState.selectedDotId = null
            pane = 'work'
          }}
        >
          <i class="fa-solid fa-box-archive"></i>
          {L.board_files()}
        </button>
      </li>
      <li class="menu-title flex-row items-center justify-between px-2">
        <span><i class="fa-solid fa-comments mr-2"></i>{L.board_chats()}</span>
        <button type="button" class="btn btn-ghost btn-xs btn-square" onclick={() => add('chat')} aria-label={L.board_chats()}>
          <i class="fa-solid fa-plus"></i>
        </button>
      </li>
      {#each dotsOf('chat') as chat (chat.id)}
        <li>
          <button
            type="button"
            data-dot-id={chat.id}
            class:menu-active={pane === 'work' && boardState.selectedId === chat.id}
            onclick={() => selectDot(chat.id)}
          >
            <i class="fa-solid fa-comment"></i>
            {chat.kind === 'chat' ? chat.title : chat.id}
            {#if boardState.board && isLinked(boardState.board, chat.id)}
              <i class="fa-solid fa-link ml-auto text-warning"></i>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="btn btn-sm mt-auto {pane === 'history' ? 'btn-primary' : 'btn-ghost'}"
      onclick={() => (pane = pane === 'history' ? 'work' : 'history')}
    >
      <i class="fa-solid fa-clock-rotate-left"></i>
      {L.board_history()}
    </button>
  </aside>
  <main class="board-main">
    {#if pane === 'history'}
      <BoardHistory />
    {:else if active?.kind === 'canvas'}
      <BoardCanvas canvasId={active.id} />
    {:else if active?.kind === 'doc'}
      <BoardDoc docId={active.id} />
    {:else if boardState.selectedId === 'files'}
      <BoardFiles />
    {:else if active?.kind === 'chat'}
      <BoardChat chatId={active.id} />
    {:else}
      <div class="flex flex-1 items-center justify-center p-6">
        <div class="text-center opacity-70">
          <i class="fa-solid fa-hand-pointer mb-3 text-2xl"></i>
          <p>{L.board_pick()}</p>
        </div>
      </div>
    {/if}
  </main>
  <BoardInspector />
</div>
