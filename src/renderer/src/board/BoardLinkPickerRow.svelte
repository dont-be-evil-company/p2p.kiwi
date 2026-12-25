<script lang="ts">
  import { L } from '../translations'
  import type { BoardDot } from '../../../shared/kiwiboard/types'
  import { pickerDescription, pickerTitle, pickerTypeId, type DotTypeId } from './boardLabels'

  let {
    dot,
    active = false,
    prefix = '',
    onclick,
  }: {
    dot: BoardDot
    active?: boolean
    prefix?: string
    onclick: () => void
  } = $props()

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

  const title = $derived(pickerTitle(dot))
  const description = $derived(pickerDescription(dot))
  const type = $derived(typeLabel(pickerTypeId(dot)))
</script>

<button
  type="button"
  class="btn h-auto min-h-10 justify-start py-2 {active ? 'btn-primary' : 'btn-ghost'}"
  {onclick}
>
  <span class="flex min-w-0 flex-1 flex-col items-start text-left">
    <span class="w-full truncate font-semibold">{prefix ? `${prefix} · ${title}` : title}</span>
    {#if description}
      <span class="w-full truncate text-xs font-normal opacity-70">{description}</span>
    {/if}
  </span>
  <span class="badge badge-ghost badge-sm shrink-0 font-normal">{type}</span>
</button>
