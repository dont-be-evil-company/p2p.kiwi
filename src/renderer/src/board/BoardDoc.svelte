<script lang="ts">
  import { onDestroy } from 'svelte'
  import { Editor, Extension } from '@tiptap/core'
  import Collaboration from '@tiptap/extension-collaboration'
  import { yCursorPlugin, ySyncPluginKey } from '@tiptap/y-tiptap'
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import type { DocDot } from '../../../shared/kiwiboard/types'
  import BoardNameField from './BoardNameField.svelte'
  import { confirmAction } from '../confirmAction.svelte'
  import BoardDocToolbar from './doc/BoardDocToolbar.svelte'
  import { docFragmentName } from './docFragment'
  import { boardDocExtensions, setBoardImageBlobLookup } from './docExtensions'
  import {
    publishPointer,
    publishUser,
    readRemotePointers,
    type RemotePointer,
  } from './presence'

  let { docId }: { docId: string } = $props()
  let host: HTMLDivElement | undefined = $state()
  let stage: HTMLDivElement | undefined = $state()
  let fileInput: HTMLInputElement | undefined = $state()
  let editor = $state<Editor | null>(null)
  let revision = $state(0)
  let remotePointers = $state<RemotePointer[]>([])
  let lastPointerPublish = 0
  let docAlive = false

  const current = $derived(
    boardState.board?.dots[docId] && boardState.board.dots[docId].kind === 'doc'
      ? (boardState.board.dots[docId] as DocDot)
      : null,
  )

  const caretExtension = (awareness: NonNullable<typeof boardState.engine>['awareness']) =>
    Extension.create({
      name: 'boardCarets',
      addProseMirrorPlugins() {
        return [
          yCursorPlugin(awareness, {
            awarenessStateFilter: (currentClientId, userClientId, state) => {
              if (currentClientId === userClientId) return false
              const pointer = state.pointer as { surface?: string; id?: string } | undefined
              const user = state.user as { docId?: string } | undefined
              return pointer?.surface === 'doc' && pointer.id === docId
                ? true
                : user?.docId === docId
            },
            cursorBuilder: (user) => {
              const caret = document.createElement('span')
              caret.classList.add('board-doc-caret')
              caret.style.borderColor = user.color
              const label = document.createElement('span')
              label.classList.add('board-doc-caret-label')
              label.style.backgroundColor = user.color
              label.style.color = String(user.foregroundColor ?? '#ffffff')
              label.textContent = user.name
              caret.appendChild(label)
              return caret
            },
            selectionBuilder: (user) => ({
              class: 'board-doc-selection',
              style: `background-color: ${user.color}55`,
            }),
          }),
        ]
      },
    })

  const refreshRemotePointers = (): void => {
    queueMicrotask(() => {
      if (!docAlive) return
      const awareness = boardState.engine?.awareness
      remotePointers = awareness ? readRemotePointers(awareness, 'doc', docId) : []
    })
  }

  const publishDocPointer = (evt: PointerEvent | null): void => {
    const awareness = boardState.engine?.awareness
    if (!awareness || !stage) return
    if (!evt) {
      publishPointer(awareness, null)
      return
    }
    const now = Date.now()
    if (now - lastPointerPublish < 40) return
    lastPointerPublish = now
    const rect = stage.getBoundingClientRect()
    publishPointer(awareness, {
      surface: 'doc',
      id: docId,
      x: evt.clientX - rect.left + stage.scrollLeft,
      y: evt.clientY - rect.top + stage.scrollTop,
    })
  }

  const mount = (): void => {
    if (!host || editor || !boardState.engine) return
    const engine = boardState.engine
    setBoardImageBlobLookup((hash) => engine.blobs.get(hash))
    publishUser(engine.awareness, boardState.actor, docId)
    editor = new Editor({
      element: host,
      extensions: [
        ...boardDocExtensions({
          uniqueIdFilter: (transaction) => !transaction.getMeta(ySyncPluginKey),
        }),
        Collaboration.configure({
          document: engine.doc,
          field: docFragmentName(docId),
        }),
        caretExtension(engine.awareness),
      ],
      onTransaction: () => {
        revision += 1
      },
      onSelectionUpdate: ({ editor: next }) => {
        const { from, to } = next.state.selection
        if (from === to) return
        const text = next.state.doc.textBetween(from, to, ' ')
        const node = next.state.doc.nodeAt(Math.max(0, from - 1))
        const blockId = (node?.attrs?.id as string | undefined) ?? docId
        boardState.selectedDotId = blockId
        host?.setAttribute('data-span', JSON.stringify({ from, to, text, blockId }))
      },
    })
    engine.awareness.on('change', refreshRemotePointers)
    refreshRemotePointers()
  }

  $effect(() => {
    docAlive = true
    mount()
    return () => {
      docAlive = false
    }
  })

  onDestroy(() => {
    docAlive = false
    const engine = boardState.engine
    if (engine) {
      engine.awareness.off('change', refreshRemotePointers)
      publishPointer(engine.awareness, null)
      publishUser(engine.awareness, boardState.actor)
    }
    editor?.destroy()
    editor = null
  })

  const linkSelection = (): void => {
    if (!editor || !boardState.engine || !boardState.selectedDotId) return
    const raw = host?.getAttribute('data-span')
    if (!raw) return
    const span = JSON.parse(raw) as { text: string; blockId: string; from: number; to: number }
    const target = boardState.selectedDotId
    const created = boardState.engine.linkSpan({
      docId,
      blockId: span.blockId,
      start: span.from,
      end: span.to,
      text: span.text,
      targetId: target,
    })
    boardState.selectedDotId = created.id
  }

  const rename = (title: string): void => {
    if (!boardState.engine || !current) return
    boardState.engine.applyDocOp({ docId, title })
  }

  const remove = async (): Promise<void> => {
    const confirmed = await confirmAction({
      message: L.board_delete_doc_confirm(),
      confirmLabel: L.board_delete(),
      cancelLabel: L.cancel(),
      danger: true,
    })
    if (!confirmed) return
    boardState.deleteDot(docId)
  }

  const insertImage = async (file: File): Promise<void> => {
    if (!editor || !boardState.engine) return
    const bytes = new Uint8Array(await file.arrayBuffer())
    const blobHash = await boardState.engine.putBlob(bytes)
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'image',
        attrs: {
          src: '',
          alt: file.name,
          blobHash,
          mimeType: file.type || 'image/*',
        },
      })
      .run()
  }
</script>

<div class="board-doc" data-dot-id={docId}>
  <div class="board-doc-chrome">
    <div class="min-w-40 max-w-xs flex-1">
      <BoardNameField compact value={current?.title ?? ''} label={L.board_rename_doc()} onCommit={rename} />
    </div>
    <BoardDocToolbar
      {editor}
      {revision}
      onLinkSelection={linkSelection}
      onDelete={remove}
      onPickImage={() => fileInput?.click()}
    />
    <input
      bind:this={fileInput}
      class="hidden"
      type="file"
      accept="image/*"
      onchange={(event) => {
        const input = event.currentTarget
        const file = input.files?.[0]
        input.value = ''
        if (file) void insertImage(file)
      }}
    />
  </div>
  <div
    class="board-doc-editor"
    role="application"
    bind:this={stage}
    onpointermove={publishDocPointer}
    onpointerleave={() => {
      queueMicrotask(() => {
        if (!docAlive) return
        publishDocPointer(null)
      })
    }}
  >
    <div bind:this={host}></div>
    {#each remotePointers as pointer (pointer.clientId)}
      <div
        class="board-doc-pointer"
        style={`left:${pointer.x}px;top:${pointer.y}px;--cursor-color:${pointer.color};--name-color:${pointer.foregroundColor};--name-background:${pointer.color}`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 3l16 8-7 2-2 7z"></path>
        </svg>
        <span class="name">{pointer.name}</span>
      </div>
    {/each}
  </div>
</div>
