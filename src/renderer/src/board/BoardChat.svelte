<script lang="ts">
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import type { ChatDot, MessageDot } from '../../../shared/kiwiboard/types'
  import { isLinked } from '../../../shared/kiwiboard/links'
  import { blobUrlFor, messageSize } from './boardMedia'
  import BoardNameField from './BoardNameField.svelte'
  import BoardMediaActions from './BoardMediaActions.svelte'
  import { confirmAction } from '../confirmAction.svelte'
  import { toast } from '../toastState.svelte'
  import { sessionRoom } from '../session/sessionStore.svelte'

  let { chatId }: { chatId: string } = $props()
  let draft = $state('')
  let recording = $state(false)
  let recorder: MediaRecorder | null = null
  let chunks: Blob[] = []
  let recordStartedAt = 0
  let ownedTracks: MediaStreamTrack[] = []

  const messages = $derived(
    boardState.board
      ? (Object.values(boardState.board.dots).filter(
          (dot): dot is MessageDot => dot.kind === 'message' && dot.chatId === chatId,
        ) as MessageDot[]).sort((a, b) => a.createdAt - b.createdAt)
      : [],
  )

  const sendText = async (): Promise<void> => {
    let text = draft.trim()
    if (!text || !boardState.engine) return
    const hookResults = (await window.KiwiApi.runHook?.('chat_message', { chatId, text })) ?? []
    for (const result of hookResults) {
      if (!result || typeof result !== 'object') continue
      const table = result as { drop?: boolean; text?: string }
      if (table.drop) {
        draft = ''
        return
      }
      if (typeof table.text === 'string' && table.text.trim()) text = table.text.trim()
    }
    await boardState.engine.sendMessage({ chatId, messageType: 'text', text })
    draft = ''
  }

  const sendFile = async (evt: Event, messageType: 'image' | 'video'): Promise<void> => {
    const input = evt.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file || !boardState.engine) return
    await boardState.engine.sendMessage({
      chatId,
      messageType,
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: file.type,
      name: file.name,
    })
    input.value = ''
  }

  const stopOwnedTracks = (): void => {
    for (const track of ownedTracks) track.stop()
    ownedTracks = []
  }

  const openVoiceStream = async (): Promise<MediaStream> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      ownedTracks = stream.getTracks()
      return stream
    } catch (error) {
      const existing = sessionRoom.GetAudioStream()?.getAudioTracks()[0]
      if (!existing) throw error
      const clone = existing.clone()
      ownedTracks = [clone]
      return new MediaStream([clone])
    }
  }

  const toggleVoice = async (): Promise<void> => {
    if (recorder && recorder.state === 'recording') {
      recorder.stop()
      recording = false
      return
    }
    try {
      const stream = await openVoiceStream()
      chunks = []
      recorder = new MediaRecorder(stream)
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      recorder.onstop = async () => {
        stopOwnedTracks()
        const blob = new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' })
        await boardState.engine?.sendMessage({
          chatId,
          messageType: 'voice',
          bytes: new Uint8Array(await blob.arrayBuffer()),
          mimeType: blob.type,
          durationMs: Date.now() - recordStartedAt,
        })
        recording = false
      }
      recordStartedAt = Date.now()
      recording = true
      recorder.start()
    } catch (error) {
      stopOwnedTracks()
      recorder = null
      recording = false
      toast.show('error', error instanceof Error ? error.message : L.board_voice_failed())
    }
  }

  const urlFor = (message: MessageDot): string | null =>
    blobUrlFor(message.blobHash, message.mimeType || 'application/octet-stream')

  const chat = $derived(
    boardState.board?.dots[chatId] && boardState.board.dots[chatId].kind === 'chat'
      ? (boardState.board.dots[chatId] as ChatDot)
      : null,
  )

  const rename = (title: string): void => {
    boardState.engine?.renameChat(chatId, title)
  }

  const remove = async (): Promise<void> => {
    const confirmed = await confirmAction({
      message: L.board_delete_chat_confirm(),
      confirmLabel: L.board_delete(),
      cancelLabel: L.cancel(),
      danger: true,
    })
    if (!confirmed) return
    boardState.deleteDot(chatId)
  }
</script>

<div class="board-chat" data-dot-id={chatId}>
  <div class="flex items-center gap-2 border-b border-base-300 bg-base-100 p-2">
    <div class="min-w-0 flex-1">
      <BoardNameField compact value={chat?.title ?? ''} label={L.board_rename_chat()} onCommit={rename} />
    </div>
    <button type="button" class="btn btn-ghost btn-sm text-error" title={L.board_delete()} aria-label={L.board_delete()} onclick={remove}>
      <i class="fa-solid fa-trash"></i>
    </button>
  </div>
  <div class="board-chat-thread flex flex-1 flex-col gap-3 overflow-auto p-4">
    {#each messages as message (message.id)}
      <article
        data-dot-id={message.id}
        class="chat {message.createdBy === boardState.actor.id ? 'chat-end' : 'chat-start'}"
      >
        <div class="chat-header mb-1 text-xs opacity-70">
          <button type="button" onclick={() => (boardState.selectedDotId = message.id)}>
            {message.name || message.createdBy}
            {#if boardState.board && isLinked(boardState.board, message.id)}
              <i class="fa-solid fa-link ml-1 text-warning"></i>
            {/if}
          </button>
        </div>
        <div
          class="chat-bubble {message.createdBy === boardState.actor.id
            ? 'chat-bubble-primary'
            : ''} {boardState.board && isLinked(boardState.board, message.id) ? 'outline outline-warning' : ''}"
        >
          {#if message.messageType === 'text'}
            <p>{message.text}</p>
          {:else if message.messageType === 'image' && urlFor(message)}
            <img src={urlFor(message)} alt={message.name || ''} />
          {:else if (message.messageType === 'voice' || message.messageType === 'video') && urlFor(message)}
            {#if message.messageType === 'voice'}
              <audio controls src={urlFor(message)}></audio>
            {:else}
              <video controls src={urlFor(message)}><track kind="captions" /></video>
            {/if}
          {/if}
          {#if message.blobHash}
            {#if message.name}
              <p class="mt-1 text-xs opacity-80">{message.name}</p>
            {/if}
            <BoardMediaActions
              hash={message.blobHash}
              mimeType={message.mimeType}
              name={message.name || message.messageType}
              size={messageSize(message)}
            />
          {/if}
        </div>
      </article>
    {/each}
  </div>
  <form
    class="flex flex-wrap items-center gap-2 border-t border-base-300 bg-base-100 p-3"
    onsubmit={(evt) => {
      evt.preventDefault()
      void sendText()
    }}
  >
    <label class="input flex-1">
      <i class="fa-solid fa-comment opacity-50"></i>
      <input bind:value={draft} placeholder={L.chat_placeholder()} />
    </label>
    <button type="submit" class="btn btn-primary btn-sm">
      <i class="fa-solid fa-paper-plane"></i>
      {L.send()}
    </button>
    <label class="btn btn-ghost btn-sm" title={L.board_image()} aria-label={L.board_image()}>
      <i class="fa-solid fa-image"></i>
      <input type="file" accept="image/*" hidden onchange={(evt) => sendFile(evt, 'image')} />
    </label>
    <label class="btn btn-ghost btn-sm" title={L.board_video()} aria-label={L.board_video()}>
      <i class="fa-solid fa-video"></i>
      <input type="file" accept="video/*" hidden onchange={(evt) => sendFile(evt, 'video')} />
    </label>
    <button
      type="button"
      class="btn btn-sm {recording ? 'btn-error' : 'btn-ghost'}"
      title={recording ? L.board_recording() : L.board_voice()}
      aria-label={recording ? L.board_recording() : L.board_voice()}
      onclick={() => void toggleVoice()}
    >
      <i class="fa-solid {recording ? 'fa-stop' : 'fa-microphone'}"></i>
    </button>
  </form>
</div>
