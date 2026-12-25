<script lang="ts">
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import { pickerSearchText, pickerTypeId, type DotTypeId } from './boardLabels'
  import BoardLinkPickerRow from './BoardLinkPickerRow.svelte'
  import type { BoardDot, BlockDot, ChatDot, DocDot, FileDot, MessageDot, ShapeDot } from '../../../shared/kiwiboard/types'

  let {
    open = false,
    sourceId,
    onClose,
    onPick,
  }: {
    open?: boolean
    sourceId: string
    onClose: () => void
    onPick: (id: string) => void
  } = $props()

  type Section = 'root' | 'canvases' | 'docs' | 'files' | 'chats'
  let section = $state<Section>('root')
  let focusId = $state<string | null>(null)
  let chosen = $state<string | null>(null)
  let query = $state('')
  let linkSourceId = $state('')

  const typeLabel = (id: DotTypeId): string => {
    switch (id) {
      case 'canvas':
        return L.board_type_canvas()
      case 'doc':
        return L.board_type_doc()
      case 'chat':
        return L.board_type_chat()
      case 'file':
        return L.board_type_file()
      case 'span':
        return L.board_type_span()
      case 'paragraph':
        return L.board_type_paragraph()
      case 'heading':
        return L.board_type_heading()
      case 'list':
        return L.board_type_list()
      case 'rect':
        return L.board_type_rect()
      case 'ellipse':
        return L.board_type_ellipse()
      case 'diamond':
        return L.board_type_diamond()
      case 'line':
        return L.board_type_line()
      case 'arrow':
        return L.board_type_arrow()
      case 'freehand':
        return L.board_type_freehand()
      case 'text':
        return L.board_type_text()
      case 'image':
        return L.board_type_image()
      case 'audio':
        return L.board_type_audio()
      case 'video':
        return L.board_type_video()
      case 'pdf':
        return L.board_type_pdf()
    }
  }

  const dots = $derived(boardState.board ? Object.values(boardState.board.dots) : [])
  const matches = (item: BoardDot): boolean => {
    const needle = query.trim().toLowerCase()
    if (!needle) return true
    return pickerSearchText(item, typeLabel(pickerTypeId(item))).includes(needle)
  }

  const canvases = $derived(dots.filter((dot): dot is Extract<BoardDot, { kind: 'canvas' }> => dot.kind === 'canvas'))
  const docs = $derived(dots.filter((dot): dot is DocDot => dot.kind === 'doc'))
  const files = $derived(dots.filter((dot): dot is FileDot => dot.kind === 'file'))
  const chats = $derived(dots.filter((dot): dot is ChatDot => dot.kind === 'chat'))
  const focusDot = $derived(focusId ? boardState.board?.dots[focusId] : null)

  const openSection = (next: Section): void => {
    section = next
    focusId = null
    chosen = null
    boardState.showWork()
    if (next === 'files') boardState.selectedId = 'files'
    if (next === 'canvases' && canvases[0]) boardState.selectedId = canvases[0].id
    if (next === 'docs' && docs[0]) boardState.selectedId = docs[0].id
    if (next === 'chats' && chats[0]) boardState.selectedId = chats[0].id
  }

  const openCanvas = (id: string): void => {
    focusId = id
    chosen = id
    boardState.showWork()
    boardState.selectedId = id
  }

  const openDoc = (id: string): void => {
    focusId = id
    chosen = id
    boardState.showWork()
    boardState.selectedId = id
  }

  const openChat = (id: string): void => {
    focusId = id
    chosen = id
    boardState.showWork()
    boardState.selectedId = id
  }

  const choose = (id: string): void => {
    chosen = id
  }

  const confirm = (): void => {
    if (!chosen || chosen === linkSourceId) return
    onPick(chosen)
    onClose()
  }

  const reset = (): void => {
    section = 'root'
    focusId = null
    chosen = null
    query = ''
  }

  $effect(() => {
    if (open) {
      linkSourceId = sourceId
      return
    }
    reset()
  })

  const shapes = $derived(
    focusId
      ? dots.filter((dot): dot is ShapeDot => dot.kind === 'shape' && dot.canvasId === focusId && matches(dot) && dot.id !== linkSourceId)
      : [],
  )
  const blocks = $derived(
    focusId
      ? dots.filter(
          (dot): dot is BlockDot =>
            dot.kind === 'block' && dot.docId === focusId && matches(dot) && dot.id !== linkSourceId,
        )
      : [],
  )
  const spans = $derived(
    focusId
      ? dots.filter(
          (dot) =>
            dot.kind === 'span' &&
            dot.docId === focusId &&
            matches(dot) &&
            dot.id !== linkSourceId,
        )
      : [],
  )
  const messages = $derived(
    focusId
      ? dots.filter(
          (dot): dot is MessageDot =>
            dot.kind === 'message' && dot.chatId === focusId && matches(dot) && dot.id !== linkSourceId,
        )
      : [],
  )
</script>

{#if open}
  <dialog class="modal modal-open" aria-labelledby="board-link-picker-title">
    <div class="modal-box max-w-2xl">
      <h3 id="board-link-picker-title" class="text-lg font-bold">{L.board_link_picker()}</h3>
      <label class="input mt-3 w-full">
        <i class="fa-solid fa-magnifying-glass opacity-50"></i>
        <input bind:value={query} placeholder={L.board_link_search()} />
      </label>
      <div class="mt-3 flex max-h-80 flex-col gap-2 overflow-auto">
        {#if section !== 'root'}
          <button type="button" class="btn btn-ghost btn-sm justify-start" onclick={() => (section = 'root')}>
            <i class="fa-solid fa-arrow-left"></i>
            {L.board_link_back()}
          </button>
        {/if}
        {#if section === 'root'}
          <button type="button" class="btn btn-ghost justify-start" onclick={() => openSection('canvases')}>
            <i class="fa-solid fa-chalkboard"></i>
            {L.board_canvases()}
          </button>
          <button type="button" class="btn btn-ghost justify-start" onclick={() => openSection('docs')}>
            <i class="fa-solid fa-file-lines"></i>
            {L.board_docs()}
          </button>
          <button type="button" class="btn btn-ghost justify-start" onclick={() => openSection('files')}>
            <i class="fa-solid fa-folder-open"></i>
            {L.board_files()}
          </button>
          <button type="button" class="btn btn-ghost justify-start" onclick={() => openSection('chats')}>
            <i class="fa-solid fa-comments"></i>
            {L.board_chats()}
          </button>
        {:else if section === 'canvases' && !focusId}
          {#each canvases.filter((item) => matches(item) && item.id !== linkSourceId) as canvas (canvas.id)}
            <BoardLinkPickerRow dot={canvas} onclick={() => openCanvas(canvas.id)} />
          {:else}
            <p class="px-2 text-sm opacity-70">{L.board_link_empty()}</p>
          {/each}
        {:else if section === 'canvases' && focusId}
          {#if focusDot}
            <BoardLinkPickerRow
              dot={focusDot}
              active={chosen === focusId}
              prefix={L.board_link_here()}
              onclick={() => choose(focusId!)}
            />
          {/if}
          {#each shapes as shape (shape.id)}
            <BoardLinkPickerRow
              dot={shape}
              active={chosen === shape.id}
              onclick={() => {
                choose(shape.id)
                boardState.selectedId = shape.canvasId
              }}
            />
          {/each}
        {:else if section === 'docs' && !focusId}
          {#each docs.filter((item) => matches(item) && item.id !== linkSourceId) as doc (doc.id)}
            <BoardLinkPickerRow dot={doc} onclick={() => openDoc(doc.id)} />
          {:else}
            <p class="px-2 text-sm opacity-70">{L.board_link_empty()}</p>
          {/each}
        {:else if section === 'docs' && focusId}
          {#if focusDot}
            <BoardLinkPickerRow
              dot={focusDot}
              active={chosen === focusId}
              prefix={L.board_link_here()}
              onclick={() => choose(focusId!)}
            />
          {/if}
          {#each blocks as block (block.id)}
            <BoardLinkPickerRow
              dot={block}
              active={chosen === block.id}
              onclick={() => {
                choose(block.id)
                boardState.selectedId = block.docId
              }}
            />
          {/each}
          {#each spans as span (span.id)}
            <BoardLinkPickerRow
              dot={span}
              active={chosen === span.id}
              onclick={() => {
                choose(span.id)
                boardState.selectedId = span.kind === 'span' ? span.docId : focusId
              }}
            />
          {/each}
        {:else if section === 'files'}
          {#each files.filter((item) => matches(item) && item.id !== linkSourceId) as file (file.id)}
            <BoardLinkPickerRow
              dot={file}
              active={chosen === file.id}
              onclick={() => {
                choose(file.id)
                boardState.showWork()
                boardState.selectedId = 'files'
              }}
            />
          {:else}
            <p class="px-2 text-sm opacity-70">{L.board_link_empty()}</p>
          {/each}
        {:else if section === 'chats' && !focusId}
          {#each chats.filter((item) => matches(item) && item.id !== linkSourceId) as chat (chat.id)}
            <BoardLinkPickerRow dot={chat} onclick={() => openChat(chat.id)} />
          {:else}
            <p class="px-2 text-sm opacity-70">{L.board_link_empty()}</p>
          {/each}
        {:else if section === 'chats' && focusId}
          {#if focusDot}
            <BoardLinkPickerRow
              dot={focusDot}
              active={chosen === focusId}
              prefix={L.board_link_here()}
              onclick={() => choose(focusId!)}
            />
          {/if}
          {#each messages as message (message.id)}
            <BoardLinkPickerRow
              dot={message}
              active={chosen === message.id}
              onclick={() => {
                choose(message.id)
                boardState.selectedId = message.chatId
              }}
            />
          {/each}
        {/if}
      </div>
      <div class="modal-action">
        <button type="button" class="btn" onclick={onClose}>{L.cancel()}</button>
        <button type="button" class="btn btn-primary" disabled={!chosen || chosen === linkSourceId} onclick={confirm}>
          <i class="fa-solid fa-link"></i>
          {L.board_link()}
        </button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop">
      <button type="button" onclick={onClose}>close</button>
    </form>
  </dialog>
{/if}
