<script lang="ts">
  import ColorPicker from 'svelte-awesome-color-picker'
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import { linkedIds } from '../../../shared/kiwiboard/links'
  import type { BoardDot, MessageDot, ShapeDot } from '../../../shared/kiwiboard/types'
  import { bytesToBlobUrl } from './blobUrl'

  const dot = $derived(boardState.selectedDot)
  const links = $derived(
    boardState.board && dot
      ? linkedIds(boardState.board, dot.id)
          .map((id) => boardState.board!.dots[id])
          .filter((item): item is BoardDot => Boolean(item))
      : [],
  )

  let linkTarget = $state('')

  const labelFor = (item: BoardDot): string => {
    if (item.kind === 'canvas' || item.kind === 'doc' || item.kind === 'chat') return item.title
    if (item.kind === 'file') return item.title || item.name
    if (item.kind === 'message') return item.text || item.messageType
    if (item.kind === 'shape') return item.shape
    if (item.kind === 'block' || item.kind === 'span') return item.text || item.kind
    return 'dot'
  }

  const jump = (id: string): void => {
    boardState.selectedDotId = id
    const target = boardState.board?.dots[id]
    if (!target) return
    if (target.kind === 'shape') boardState.selectedId = target.canvasId
    else if (target.kind === 'block' || target.kind === 'span') boardState.selectedId = target.docId
    else if (target.kind === 'message') boardState.selectedId = target.chatId
    else if (target.kind === 'file') boardState.selectedId = 'files'
    else boardState.selectedId = target.id
  }

  const playUrl = (message: MessageDot): string | null => {
    if (!message.blobHash) return null
    const bytes = boardState.engine?.blobs.get(message.blobHash)
    if (!bytes) return null
    return bytesToBlobUrl(bytes, message.mimeType || 'audio/webm')
  }

  const shape = $derived(dot?.kind === 'shape' ? (dot as ShapeDot) : null)
  let stroke = $state('#f4f4f5')
  let fillHex = $state('#3b82f6')
  let pickerReady = $state(false)

  $effect(() => {
    if (!shape) {
      pickerReady = false
      return () => {}
    }
    stroke = shape.stroke
    if (shape.fill !== 'transparent') fillHex = shape.fill
    pickerReady = false
    const id = requestAnimationFrame(() => {
      pickerReady = true
    })
    return () => cancelAnimationFrame(id)
  })

  const applyShapeColors = (nextStroke: string, nextFill: string): void => {
    if (!pickerReady || !shape || !boardState.engine) return
    if (shape.stroke === nextStroke && shape.fill === nextFill) return
    boardState.engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId: shape.canvasId,
      shape: { id: shape.id, stroke: nextStroke, fill: nextFill },
    })
  }
</script>

<aside class="board-inspector border-l border-base-300 bg-base-100 p-4">
  {#if dot}
    <div class="mb-4 flex items-center gap-2">
      <span class="badge badge-primary badge-outline">{dot.kind}</span>
      <h3 class="truncate font-semibold">{labelFor(dot)}</h3>
    </div>
    <dl class="mb-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
      <dt class="opacity-60">{L.board_created_by()}</dt>
      <dd class="truncate" title={dot.createdBy}>{dot.createdBy}</dd>
      <dt class="opacity-60">{L.board_created_at()}</dt>
      <dd>{new Date(dot.createdAt).toLocaleString()}</dd>
      <dt class="opacity-60">{L.board_modified_by()}</dt>
      <dd class="truncate" title={dot.lastModifiedBy}>{dot.lastModifiedBy}</dd>
      <dt class="opacity-60">{L.board_modified_at()}</dt>
      <dd>{new Date(dot.lastModifiedAt).toLocaleString()}</dd>
    </dl>
    {#if shape}
      <div class="mb-4 flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs opacity-70">{L.board_stroke()}</span>
          <ColorPicker
            bind:hex={stroke}
            label=""
            isTextInput={false}
            isAlpha={false}
            onInput={(color) => {
              if (color.hex) applyShapeColors(color.hex, shape.fill)
            }}
          />
        </div>
        <div class="flex items-center gap-2">
          <span class="text-xs opacity-70">{L.board_fill()}</span>
          <ColorPicker
            bind:hex={fillHex}
            label=""
            isTextInput={false}
            isAlpha={false}
            onInput={(color) => {
              if (color.hex) applyShapeColors(shape.stroke, color.hex)
            }}
          />
          <button
            type="button"
            class="btn btn-xs {shape.fill === 'transparent' ? 'btn-primary' : 'btn-ghost'}"
            onclick={() => applyShapeColors(shape.stroke, 'transparent')}
          >
            {L.board_fill_transparent()}
          </button>
        </div>
      </div>
    {/if}
    <h4 class="mb-2 text-sm font-semibold">
      <i class="fa-solid fa-link mr-2"></i>
      {L.board_linked()}
    </h4>
    <ul class="mb-4 flex flex-col gap-2">
      {#each links as linked (linked.id)}
        <li class="rounded-box bg-base-200 p-2">
          <div class="flex items-center gap-2">
            <button type="button" class="btn btn-ghost btn-xs flex-1 justify-start" onclick={() => jump(linked.id)}>
              {linked.kind} · {labelFor(linked)}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              onclick={() => boardState.engine?.unlinkDots(dot.id, linked.id)}
            >
              {L.board_unlink()}
            </button>
          </div>
          {#if linked.kind === 'message' && (linked.messageType === 'voice' || linked.messageType === 'video') && playUrl(linked)}
            {#if linked.messageType === 'voice'}
              <audio class="mt-2 w-full" controls src={playUrl(linked)}></audio>
            {:else}
              <video class="mt-2" controls src={playUrl(linked)}><track kind="captions" /></video>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
    <form
      class="flex flex-col gap-2"
      onsubmit={(evt) => {
        evt.preventDefault()
        if (linkTarget) boardState.engine?.linkDots(dot.id, linkTarget)
        linkTarget = ''
      }}
    >
      <select class="select select-bordered w-full" bind:value={linkTarget}>
        <option value="">{L.board_link_to()}</option>
        {#each Object.values(boardState.board?.dots ?? {}) as candidate (candidate.id)}
          {#if candidate.id !== dot.id}
            <option value={candidate.id}>{candidate.kind} · {labelFor(candidate)}</option>
          {/if}
        {/each}
      </select>
      <button type="submit" class="btn btn-primary btn-sm" disabled={!linkTarget}>
        <i class="fa-solid fa-link"></i>
        {L.board_link()}
      </button>
    </form>
  {:else}
    <div class="flex h-full flex-col items-center justify-center text-center opacity-70">
      <i class="fa-solid fa-circle-info mb-3 text-2xl"></i>
      <p>{L.board_select_dot()}</p>
    </div>
  {/if}
</aside>
