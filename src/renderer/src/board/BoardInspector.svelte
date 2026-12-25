<script lang="ts">
  import ColorPicker from 'svelte-awesome-color-picker'
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import { linkedIds } from '../../../shared/kiwiboard/links'
  import type { BoardDot, FileDot, MessageDot, ShapeDot } from '../../../shared/kiwiboard/types'
  import { labelForDot } from './boardLabels'
  import { fileSize, messageSize } from './boardMedia'
  import BoardLinkPicker from './BoardLinkPicker.svelte'
  import BoardMediaActions from './BoardMediaActions.svelte'

  const dot = $derived(boardState.selectedDot)
  const links = $derived(
    boardState.board && dot
      ? linkedIds(boardState.board, dot.id)
          .map((id) => boardState.board!.dots[id])
          .filter((item): item is BoardDot => Boolean(item))
      : [],
  )

  let pickerOpen = $state(false)
  let pickerSourceId = $state('')
  let metaDotId = $state('')
  let metaTitle = $state('')
  let metaDescription = $state('')

  $effect(() => {
    if (!dot) {
      metaDotId = ''
      return
    }
    if (dot.id === metaDotId) return
    metaDotId = dot.id
    metaTitle = dot.title ?? ''
    metaDescription = dot.description ?? ''
  })

  const requiredTitle = (item: BoardDot): boolean =>
    item.kind === 'canvas' || item.kind === 'doc' || item.kind === 'chat'

  const saveMeta = (): void => {
    if (!dot || !boardState.engine) return
    const title = metaTitle.trim()
    const description = metaDescription.trim()
    if (requiredTitle(dot) && !title) {
      metaTitle = dot.title ?? ''
      return
    }
    boardState.engine.updateDot(dot.id, { title, description })
    metaTitle = title
    metaDescription = description
  }

  const jump = (id: string): void => {
    boardState.selectedDotId = id
    const target = boardState.board?.dots[id]
    if (!target) return
    boardState.showWork()
    if (target.kind === 'shape') boardState.selectedId = target.canvasId
    else if (target.kind === 'block' || target.kind === 'span') boardState.selectedId = target.docId
    else if (target.kind === 'message') boardState.selectedId = target.chatId
    else if (target.kind === 'file') boardState.selectedId = 'files'
    else boardState.selectedId = target.id
    boardState.flashDot(id)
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
      <h3 class="truncate font-semibold">{labelForDot(dot)}</h3>
    </div>
    <div class="mb-4 flex flex-col gap-2">
      <label class="flex flex-col gap-1 text-sm">
        <span class="opacity-70">{L.board_meta_title()}</span>
        <input
          class="input input-sm w-full"
          bind:value={metaTitle}
          maxlength="80"
          onblur={saveMeta}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              saveMeta()
            }
          }}
        />
      </label>
      <label class="flex flex-col gap-1 text-sm">
        <span class="opacity-70">{L.board_meta_description()}</span>
        <textarea
          class="textarea textarea-sm w-full"
          bind:value={metaDescription}
          rows="2"
          maxlength="240"
          onblur={saveMeta}
        ></textarea>
      </label>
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
    {#if dot.kind === 'file'}
      <div class="mb-4">
        <BoardMediaActions
          hash={(dot as FileDot).blobHash}
          mimeType={(dot as FileDot).mimeType}
          name={(dot as FileDot).name}
          size={fileSize(dot as FileDot)}
        />
      </div>
    {:else if dot.kind === 'message' && (dot as MessageDot).blobHash}
      <div class="mb-4">
        <BoardMediaActions
          hash={(dot as MessageDot).blobHash}
          mimeType={(dot as MessageDot).mimeType}
          name={(dot as MessageDot).name || (dot as MessageDot).messageType}
          size={messageSize(dot as MessageDot)}
        />
      </div>
    {/if}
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
              {linked.kind} · {labelForDot(linked)}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              onclick={() => boardState.engine?.unlinkDots(dot.id, linked.id)}
            >
              {L.board_unlink()}
            </button>
          </div>
          {#if linked.kind === 'file'}
            <div class="mt-2">
              <BoardMediaActions
                hash={linked.blobHash}
                mimeType={linked.mimeType}
                name={linked.name}
                size={fileSize(linked)}
              />
            </div>
          {:else if linked.kind === 'message' && linked.blobHash}
            <div class="mt-2">
              <BoardMediaActions
                hash={linked.blobHash}
                mimeType={linked.mimeType}
                name={linked.name || linked.messageType}
                size={messageSize(linked)}
              />
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="btn btn-primary btn-sm"
      onclick={() => {
        pickerSourceId = dot.id
        pickerOpen = true
      }}
    >
      <i class="fa-solid fa-link"></i>
      {L.board_link_to()}
    </button>
    <BoardLinkPicker
      open={pickerOpen}
      sourceId={pickerSourceId}
      onClose={() => (pickerOpen = false)}
      onPick={(id) => boardState.engine?.linkDots(pickerSourceId, id)}
    />
  {:else}
    <div class="flex h-full flex-col items-center justify-center text-center opacity-70">
      <i class="fa-solid fa-circle-info mb-3 text-2xl"></i>
      <p>{L.board_select_dot()}</p>
    </div>
  {/if}
</aside>
