<script lang="ts">
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import type { BoardDiff } from '../../../shared/kiwiboard/types'

  let diff = $state<BoardDiff | null>(null)
  let fromId = $state('')
  let toId = $state('current')

  const checkpoint = (): void => {
    boardState.checkpoint('Manual checkpoint')
  }

  const revert = (id: string): void => {
    boardState.revert(id)
  }

  const runDiff = (): void => {
    if (!boardState.engine || !fromId) return
    diff = boardState.engine.diff(fromId, toId || 'current')
  }
</script>

<section class="board-history mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
  <div class="flex items-center justify-between gap-3">
    <h2 class="text-lg font-semibold">
      <i class="fa-solid fa-clock-rotate-left mr-2"></i>
      {L.board_history()}
    </h2>
    <button type="button" class="btn btn-primary btn-sm" onclick={checkpoint}>
      <i class="fa-solid fa-flag"></i>
      {L.board_checkpoint()}
    </button>
  </div>
  <ul class="timeline timeline-vertical timeline-compact">
    {#each boardState.historyIndex.snapshots as entry (entry.id)}
      <li>
        <div class="timeline-middle">
          <i class="fa-solid fa-circle text-[8px] opacity-50"></i>
        </div>
        <div class="timeline-end timeline-box mb-2 flex w-full items-center justify-between gap-3">
          <div>
            <p class="font-medium">{entry.label}</p>
            <p class="text-xs opacity-70">{new Date(entry.at).toLocaleString()}</p>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" onclick={() => revert(entry.id)}>
            <i class="fa-solid fa-rotate-left"></i>
            {L.board_revert()}
          </button>
        </div>
        <hr />
      </li>
    {/each}
  </ul>
  <div class="flex flex-wrap items-end gap-2">
    <label class="form-control">
      <span class="label mb-1 text-xs">{L.board_from()}</span>
      <select class="select select-bordered select-sm" bind:value={fromId}>
        <option value="">{L.board_from()}</option>
        {#each boardState.historyIndex.snapshots as entry (entry.id)}
          <option value={entry.id}>{entry.label}</option>
        {/each}
      </select>
    </label>
    <label class="form-control">
      <span class="label mb-1 text-xs">{L.board_current()}</span>
      <select class="select select-bordered select-sm" bind:value={toId}>
        <option value="current">{L.board_current()}</option>
        {#each boardState.historyIndex.snapshots as entry (entry.id)}
          <option value={entry.id}>{entry.label}</option>
        {/each}
      </select>
    </label>
    <button type="button" class="btn btn-sm" onclick={runDiff} disabled={!fromId}>
      <i class="fa-solid fa-code-compare"></i>
      {L.board_diff()}
    </button>
  </div>
  {#if diff}
    <ul class="flex flex-col gap-1">
      {#each diff.changes as change (change.id + change.change)}
        <li class="rounded-box bg-base-100 px-3 py-2 text-sm">
          <span class="badge badge-sm mr-2 {change.change === 'added' ? 'badge-success' : change.change === 'removed' ? 'badge-error' : 'badge-warning'}">
            {change.change}
          </span>
          {change.kind} {change.id.slice(0, 8)} {change.fields?.join(', ') ?? ''}
        </li>
      {/each}
    </ul>
  {/if}
</section>
