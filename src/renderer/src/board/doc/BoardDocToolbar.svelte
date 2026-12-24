<script lang="ts">
  import type { Editor } from '@tiptap/core'
  import { L } from '../../translations'

  let {
    editor,
    revision,
    onLinkSelection,
    onDelete,
    onPickImage,
  }: {
    editor: Editor | null
    revision: number
    onLinkSelection: () => void
    onDelete: () => void
    onPickImage: () => void
  } = $props()

  let headingOpen = $state(false)
  let listOpen = $state(false)
  let linkOpen = $state(false)
  let findOpen = $state(false)
  let linkUrl = $state('')
  let searchTerm = $state('')
  let replaceTerm = $state('')
  let caseSensitive = $state(false)
  let wholeWord = $state(false)
  let useRegex = $state(false)

  const active = (name: string, attrs?: Record<string, unknown>): boolean => {
    return revision >= 0 && Boolean(editor?.isActive(name, attrs))
  }

  const run = (command: (current: Editor) => void): void => {
    if (!editor) return
    command(editor)
  }

  const setHeading = (level: 1 | 2 | 3 | 4 | 0): void => {
    run((current) => {
      if (level === 0) current.chain().focus().setParagraph().run()
      else current.chain().focus().toggleHeading({ level }).run()
    })
    headingOpen = false
  }

  const applyLink = (): void => {
    const href = linkUrl.trim()
    run((current) => {
      if (!href) current.chain().focus().unsetLink().run()
      else current.chain().focus().extendMarkRange('link').setLink({ href }).run()
    })
    linkOpen = false
  }

  const openLink = (): void => {
    linkUrl = String(editor?.getAttributes('link').href ?? '')
    linkOpen = !linkOpen
    findOpen = false
  }

  const applySearch = (): void => {
    run((current) => {
      current.commands.setCaseSensitive(caseSensitive)
      current.commands.setWholeWord(wholeWord)
      current.commands.setUseRegex(useRegex)
      current.commands.setSearchTerm(searchTerm)
      current.commands.setReplaceTerm(replaceTerm)
    })
  }

  const resultLabel = $derived.by(() => {
    if (revision < 0) return ''
    const storage = editor?.storage.findAndReplace
    if (!storage?.searchTerm) return ''
    const total = storage.results.length
    const index = storage.currentIndex == null ? 0 : storage.currentIndex + 1
    return total === 0 ? '0/0' : `${index}/${total}`
  })
</script>

<div class="board-doc-toolbar">
  <button type="button" class="btn btn-ghost btn-sm" title={L.board_undo()} aria-label={L.board_undo()} onclick={() => run((current) => current.chain().focus().undo().run())}>
    <i class="fa-solid fa-rotate-left"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" title={L.board_redo()} aria-label={L.board_redo()} onclick={() => run((current) => current.chain().focus().redo().run())}>
    <i class="fa-solid fa-rotate-right"></i>
  </button>
  <div class="board-doc-menu">
    <button type="button" class="btn btn-ghost btn-sm" title={L.board_heading()} aria-label={L.board_heading()} onclick={() => (headingOpen = !headingOpen)}>
      H
      <i class="fa-solid fa-caret-down"></i>
    </button>
    {#if headingOpen}
      <div class="board-doc-menu-panel">
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('paragraph')} onclick={() => setHeading(0)}>{L.board_paragraph()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('heading', { level: 1 })} onclick={() => setHeading(1)}>{L.board_heading_1()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('heading', { level: 2 })} onclick={() => setHeading(2)}>{L.board_heading_2()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('heading', { level: 3 })} onclick={() => setHeading(3)}>{L.board_heading_3()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('heading', { level: 4 })} onclick={() => setHeading(4)}>{L.board_heading_4()}</button>
      </div>
    {/if}
  </div>
  <div class="board-doc-menu">
    <button type="button" class="btn btn-ghost btn-sm" title={L.board_list()} aria-label={L.board_list()} onclick={() => (listOpen = !listOpen)}>
      <i class="fa-solid fa-list-ul"></i>
      <i class="fa-solid fa-caret-down"></i>
    </button>
    {#if listOpen}
      <div class="board-doc-menu-panel">
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('bulletList')} onclick={() => { run((current) => current.chain().focus().toggleBulletList().run()); listOpen = false }}>{L.board_bullet_list()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('orderedList')} onclick={() => { run((current) => current.chain().focus().toggleOrderedList().run()); listOpen = false }}>{L.board_ordered_list()}</button>
        <button type="button" class="btn btn-ghost btn-sm justify-start" class:btn-active={active('taskList')} onclick={() => { run((current) => current.chain().focus().toggleTaskList().run()); listOpen = false }}>{L.board_task_list()}</button>
      </div>
    {/if}
  </div>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('bold')} title={L.board_bold()} aria-label={L.board_bold()} onclick={() => run((current) => current.chain().focus().toggleBold().run())}>
    <i class="fa-solid fa-bold"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('italic')} title={L.board_italic()} aria-label={L.board_italic()} onclick={() => run((current) => current.chain().focus().toggleItalic().run())}>
    <i class="fa-solid fa-italic"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('underline')} title={L.board_underline()} aria-label={L.board_underline()} onclick={() => run((current) => current.chain().focus().toggleUnderline().run())}>
    <i class="fa-solid fa-underline"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('strike')} title={L.board_strike()} aria-label={L.board_strike()} onclick={() => run((current) => current.chain().focus().toggleStrike().run())}>
    <i class="fa-solid fa-strikethrough"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('code')} title={L.board_code()} aria-label={L.board_code()} onclick={() => run((current) => current.chain().focus().toggleCode().run())}>
    <i class="fa-solid fa-code"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('highlight')} title={L.board_highlight()} aria-label={L.board_highlight()} onclick={() => run((current) => current.chain().focus().toggleHighlight().run())}>
    <i class="fa-solid fa-highlighter"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('superscript')} title={L.board_superscript()} aria-label={L.board_superscript()} onclick={() => run((current) => current.chain().focus().toggleSuperscript().run())}>
    <i class="fa-solid fa-superscript"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('subscript')} title={L.board_subscript()} aria-label={L.board_subscript()} onclick={() => run((current) => current.chain().focus().toggleSubscript().run())}>
    <i class="fa-solid fa-subscript"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={editor?.isActive({ textAlign: 'left' })} title={L.board_align_left()} aria-label={L.board_align_left()} onclick={() => run((current) => current.chain().focus().setTextAlign('left').run())}>
    <i class="fa-solid fa-align-left"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={editor?.isActive({ textAlign: 'center' })} title={L.board_align_center()} aria-label={L.board_align_center()} onclick={() => run((current) => current.chain().focus().setTextAlign('center').run())}>
    <i class="fa-solid fa-align-center"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={editor?.isActive({ textAlign: 'right' })} title={L.board_align_right()} aria-label={L.board_align_right()} onclick={() => run((current) => current.chain().focus().setTextAlign('right').run())}>
    <i class="fa-solid fa-align-right"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={editor?.isActive({ textAlign: 'justify' })} title={L.board_align_justify()} aria-label={L.board_align_justify()} onclick={() => run((current) => current.chain().focus().setTextAlign('justify').run())}>
    <i class="fa-solid fa-align-justify"></i>
  </button>
  <div class="board-doc-menu">
    <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('link')} title={L.board_link()} aria-label={L.board_link()} onclick={openLink}>
      <i class="fa-solid fa-link"></i>
    </button>
    {#if linkOpen}
      <div class="board-doc-menu-panel board-doc-link-panel">
        <input class="input input-bordered input-sm" bind:value={linkUrl} placeholder={L.board_link_url()} />
        <button type="button" class="btn btn-sm" onclick={applyLink}>{L.board_link()}</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick={() => { linkUrl = ''; applyLink() }}>{L.board_unlink()}</button>
      </div>
    {/if}
  </div>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('blockquote')} title={L.board_blockquote()} aria-label={L.board_blockquote()} onclick={() => run((current) => current.chain().focus().toggleBlockquote().run())}>
    <i class="fa-solid fa-quote-left"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={active('codeBlock')} title={L.board_code_block()} aria-label={L.board_code_block()} onclick={() => run((current) => current.chain().focus().toggleCodeBlock().run())}>
    <i class="fa-solid fa-file-code"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" title={L.board_horizontal_rule()} aria-label={L.board_horizontal_rule()} onclick={() => run((current) => current.chain().focus().setHorizontalRule().run())}>
    <i class="fa-solid fa-minus"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" title={L.board_image()} aria-label={L.board_image()} onclick={onPickImage}>
    <i class="fa-solid fa-image"></i>
  </button>
  <button type="button" class="btn btn-ghost btn-sm" class:btn-active={findOpen} title={L.board_find()} aria-label={L.board_find()} onclick={() => { findOpen = !findOpen; linkOpen = false }}>
    <i class="fa-solid fa-magnifying-glass"></i>
  </button>
  <button type="button" class="btn btn-sm ml-auto" onclick={onLinkSelection}>
    <i class="fa-solid fa-link"></i>
    {L.board_link_selection()}
  </button>
  <button type="button" class="btn btn-ghost btn-sm text-error" title={L.board_delete()} aria-label={L.board_delete()} onclick={onDelete}>
    <i class="fa-solid fa-trash"></i>
  </button>
</div>
{#if findOpen}
  <div class="board-doc-find">
    <input class="input input-bordered input-sm" bind:value={searchTerm} placeholder={L.board_find()} oninput={applySearch} />
    <input class="input input-bordered input-sm" bind:value={replaceTerm} placeholder={L.board_replace()} oninput={applySearch} />
    <label class="label cursor-pointer gap-1 text-xs">
      <input type="checkbox" class="checkbox checkbox-xs" bind:checked={caseSensitive} onchange={applySearch} />
      {L.board_case_sensitive()}
    </label>
    <label class="label cursor-pointer gap-1 text-xs">
      <input type="checkbox" class="checkbox checkbox-xs" bind:checked={wholeWord} onchange={applySearch} />
      {L.board_whole_word()}
    </label>
    <label class="label cursor-pointer gap-1 text-xs">
      <input type="checkbox" class="checkbox checkbox-xs" bind:checked={useRegex} onchange={applySearch} />
      {L.board_regex()}
    </label>
    <span class="text-xs opacity-70">{resultLabel}</span>
    <button type="button" class="btn btn-ghost btn-sm" title={L.board_find_prev()} aria-label={L.board_find_prev()} onclick={() => run((current) => current.commands.goToPreviousResult())}>
      <i class="fa-solid fa-chevron-up"></i>
    </button>
    <button type="button" class="btn btn-ghost btn-sm" title={L.board_find_next()} aria-label={L.board_find_next()} onclick={() => run((current) => current.commands.goToNextResult())}>
      <i class="fa-solid fa-chevron-down"></i>
    </button>
    <button type="button" class="btn btn-sm" onclick={() => run((current) => current.commands.replace())}>{L.board_replace()}</button>
    <button type="button" class="btn btn-sm" onclick={() => run((current) => current.commands.replaceAll())}>{L.board_replace_all()}</button>
  </div>
{/if}
