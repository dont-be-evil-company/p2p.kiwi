<script lang="ts">
  import { onMount } from 'svelte'
  import { L } from './translations'
  import type { CallCameraMid, CallChatMessage, CallPeerInfo } from './callTypes'
  import { cloneSessionDescription } from './Utils'
  import type { LocalMediaState } from '../../shared/mediaTypes'
  import { emptyLocalMediaState } from '../../shared/mediaTypes'
  import AudioDevicePicker from './components/media/AudioDevicePicker.svelte'
  import CameraDevicePicker from './components/media/CameraDevicePicker.svelte'

  let peers = $state<CallPeerInfo[]>([])
  let messages = $state<CallChatMessage[]>([])
  let streams = $state<Record<string, MediaStream>>({})
  let draft = $state('')
  let mediaState = $state<LocalMediaState>(emptyLocalMediaState())
  let audioMenuOpen = $state(false)
  let cameraMenuOpen = $state(false)

  const localPeer = $derived(peers.find((peer) => peer.isLocal))
  const cameraOn = $derived(Boolean(localPeer?.cameraEnabled))
  const microphoneOn = $derived(mediaState.microphoneEnabled)

  const attachStream = (node: HTMLVideoElement, stream: MediaStream): { update: (next: MediaStream) => void; destroy: () => void } => {
    if (node.srcObject !== stream) {
      node.srcObject = stream
      void node.play?.().catch(() => undefined)
    }
    return {
      update(next: MediaStream) {
        if (node.srcObject === next) return
        node.srcObject = next
        void node.play?.().catch(() => undefined)
      },
      destroy() {
        node.srcObject = null
      }
    }
  }

  const autoscroll = (node: HTMLDivElement): { destroy: () => void } => {
    const stop = $effect.root(() => {
      $effect(() => {
        void messages.length
        node.scrollTop = node.scrollHeight
      })
    })
    return { destroy: stop }
  }

  const initial = (name: string): string => {
    const trimmed = name.trim()
    return trimmed ? trimmed[0].toUpperCase() : '?'
  }

  const formatTime = (at: number): string => {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  const sendChat = (): void => {
    const text = draft.trim()
    if (!text) return
    window.CallApi.sendChat(text)
    draft = ''
  }

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault()
    sendChat()
  }

  const sendMedia = (command: LocalMediaState extends never ? never : import('../../shared/mediaTypes').CallMediaCommand): void => {
    window.CallApi.sendMediaCommand({
      requestId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      sessionGeneration: mediaState.sessionGeneration,
      command,
    })
  }

  onMount(() => {
    const pc = new RTCPeerConnection({ iceServers: [] })
    const pendingIce: RTCIceCandidateInit[] = []
    let mids: CallCameraMid[] = []
    let pendingOffer: RTCSessionDescriptionInit | null = null
    let applyingOffer = false
    const pendingTracks: Array<{ mid: string; stream: MediaStream }> = []

    const applyMappedStream = (mid: string, stream: MediaStream): void => {
      const peerId = mids.find((item) => item.mid === mid)?.peerId
      if (!peerId) {
        pendingTracks.push({ mid, stream })
        return
      }
      streams = { ...streams, [peerId]: stream }
    }

    const flushMappedTracks = (): void => {
      const leftover: Array<{ mid: string; stream: MediaStream }> = []
      for (const item of pendingTracks) {
        const peerId = mids.find((mid) => mid.mid === item.mid)?.peerId
        if (peerId) streams = { ...streams, [peerId]: item.stream }
        else leftover.push(item)
      }
      pendingTracks.length = 0
      pendingTracks.push(...leftover)
    }

    const flushIce = async (): Promise<void> => {
      if (!pc.remoteDescription) return
      const queued = pendingIce.splice(0, pendingIce.length)
      for (const candidate of queued) {
        await pc.addIceCandidate(candidate)
      }
    }

    const applyOffer = async (): Promise<void> => {
      if (applyingOffer) return
      applyingOffer = true
      try {
        while (pendingOffer) {
          const sdp = pendingOffer
          pendingOffer = null
          await pc.setRemoteDescription(sdp)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          window.CallApi.sendAnswer(cloneSessionDescription(pc.localDescription ?? answer))
          await flushIce()
        }
      } catch (error) {
        console.error(error)
      } finally {
        applyingOffer = false
      }
    }

    pc.ontrack = (event): void => {
      const stream = event.streams[0] ?? new MediaStream([event.track])
      const mid = event.transceiver.mid
      if (mid) applyMappedStream(mid, stream)
    }
    pc.onicecandidate = (event): void => {
      if (event.candidate) window.CallApi.sendIce(event.candidate.toJSON())
    }

    window.CallApi.onChat((next) => {
      messages = next
    })
    window.CallApi.onPeers((next) => {
      peers = next
    })
    window.CallApi.onCameraMids((next) => {
      mids = next
      flushMappedTracks()
    })
    window.CallApi.onOffer((sdp) => {
      pendingOffer = sdp
      void applyOffer()
    })
    window.CallApi.onIce((candidate) => {
      if (!pc.remoteDescription) {
        pendingIce.push(candidate)
        return
      }
      void pc.addIceCandidate(candidate)
    })
    window.CallApi.onMediaState((state) => {
      mediaState = state as LocalMediaState
    })
    window.CallApi.onMediaResult((result) => {
      const payload = result as { state?: LocalMediaState }
      if (payload.state) mediaState = payload.state
    })
    window.CallApi.onRequestSync(() => {
      window.CallApi.ready()
    })
    window.CallApi.ready()

    return (): void => {
      pc.close()
    }
  })
</script>

<div class="call-window">
  <header class="call-header">
    <h1>{L.chat()}</h1>
    <div class="call-header-actions">
      <button
        type="button"
        class="dock-btn {microphoneOn ? 'is-on' : 'is-danger'}"
        title={microphoneOn ? L.microphone_active() : L.microphone_inactive()}
        aria-label={microphoneOn ? L.microphone_active() : L.microphone_inactive()}
        onclick={() => sendMedia({ type: 'set-microphone-enabled', enabled: !microphoneOn })}
      >
        <i class="fa-solid {microphoneOn ? 'fa-microphone' : 'fa-microphone-slash'}"></i>
      </button>
      <button
        type="button"
        class="dock-btn {audioMenuOpen ? 'is-on' : ''}"
        title={L.media_devices()}
        aria-label={L.media_devices()}
        onclick={() => {
          audioMenuOpen = !audioMenuOpen
          cameraMenuOpen = false
        }}
      >
        <i class="fa-solid fa-chevron-up"></i>
      </button>
      <button
        type="button"
        class="dock-btn {cameraOn ? 'is-on' : ''}"
        title={cameraOn ? L.camera_on() : L.camera_off()}
        aria-label={cameraOn ? L.camera_on() : L.camera_off()}
        onclick={() => window.CallApi.toggleCamera()}
      >
        <i class="fa-solid {cameraOn ? 'fa-video' : 'fa-video-slash'}"></i>
      </button>
      <button
        type="button"
        class="dock-btn {cameraMenuOpen ? 'is-on' : ''}"
        title={L.camera_device()}
        aria-label={L.camera_device()}
        onclick={() => {
          cameraMenuOpen = !cameraMenuOpen
          audioMenuOpen = false
        }}
      >
        <i class="fa-solid fa-chevron-up"></i>
      </button>
      <button type="button" class="dock-btn" title={L.leave()} aria-label={L.leave()} onclick={() => window.close()}>
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  </header>

  {#if audioMenuOpen}
    <div class="call-media-pop">
      <AudioDevicePicker
        state={mediaState}
        stream={null}
        onMicrophone={(deviceId) => sendMedia({ type: 'set-microphone', deviceId })}
        onOutput={(deviceId) => sendMedia({ type: 'set-audio-output', deviceId })}
        onRefresh={() => sendMedia({ type: 'refresh-devices' })}
        onUnlockLabels={() => sendMedia({ type: 'unlock-labels' })}
      />
    </div>
  {/if}
  {#if cameraMenuOpen}
    <div class="call-media-pop">
      <CameraDevicePicker
        state={mediaState}
        onCamera={(deviceId) => sendMedia({ type: 'set-camera', deviceId })}
        onEffect={(effect) => sendMedia({ type: 'set-camera-effect', effect })}
        onQuality={(quality) => sendMedia({ type: 'set-camera-quality', quality })}
        onImport={() => sendMedia({ type: 'import-background' })}
        onDelete={(backgroundId) =>
          sendMedia({ type: 'delete-background', backgroundId, replacement: { mode: 'none' } })}
        onRefresh={() => sendMedia({ type: 'refresh-devices' })}
        onUnlockLabels={() => sendMedia({ type: 'unlock-labels' })}
      />
    </div>
  {/if}

  <section class="call-grid">
    {#each peers as peer (peer.id)}
      <div class="call-tile">
        {#if peer.cameraEnabled && streams[peer.id]}
          <video autoplay playsinline muted use:attachStream={streams[peer.id]}></video>
        {:else}
          <div class="call-avatar" style="background: {peer.backgroundColor}; color: {peer.foregroundColor}">
            {initial(peer.name)}
          </div>
        {/if}
        <span class="call-name">
          {peer.name}{peer.isLocal ? ` (${L.you()})` : ''}
        </span>
      </div>
    {/each}
  </section>

  <div use:autoscroll class="call-thread">
    {#each messages as message (message.id)}
      <div class="call-message {message.from === localPeer?.id ? 'is-local' : ''}">
        <div class="call-message-meta">
          <span>{message.name}</span>
          <time>{formatTime(message.at)}</time>
        </div>
        <p>{message.text}</p>
      </div>
    {/each}
  </div>

  <form class="call-compose" onsubmit={onSubmit}>
    <input
      class="session-input"
      bind:value={draft}
      placeholder={L.chat_placeholder()}
      maxlength="2000"
    />
    <button class="session-btn session-btn-accent" type="submit">{L.send()}</button>
  </form>
</div>
