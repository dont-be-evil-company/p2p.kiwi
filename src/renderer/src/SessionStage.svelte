<script lang="ts">
  import { onDestroy, onMount, type Snippet } from 'svelte'
  import { on } from 'svelte/events'
  import { L } from './translations'
  import { appState } from './appState.svelte'
  import { toast } from './toastState.svelte'
  import {
    ConnectionType,
    getDataFromKiwiUrl,
    getUUIDv4,
    mayBeConnectionString
  } from './Utils'
  import AudioVisualizer from './AudioVisualizer.svelte'
  import AudioDevicePicker from './components/media/AudioDevicePicker.svelte'
  import CameraDevicePicker from './components/media/CameraDevicePicker.svelte'
  import SessionEndedOverlay from './SessionEndedOverlay.svelte'
  import PresenterVoteModal from './PresenterVoteModal.svelte'
  import type { Room } from './session/room.svelte'
  import { debugLog } from './debugLog.svelte'
  import MacSidecarPermissions from './MacSidecarPermissions.svelte'
  import { connectThrownText } from './session/connectionFailureText'
  import { pointInVideoContent } from './session/videoContentPoint'
  import { avatarImageUrl } from './session/avatarImage'
  import brokenVideoUrl from '../../assets/broken-video.svg?url'
  import { syncScopedNotifications } from './osNotify'
  import { isMacTitleBar, watchTitleBarColors } from './titleBar'
  import WindowControls from './WindowControls.svelte'
  import BoardWorkspace from './board/BoardWorkspace.svelte'
  import BoardChat from './board/BoardChat.svelte'
  import { boardState } from './board/boardState.svelte'

  let {
    room,
    remoteScreen = $bindable(),
    showInvite = false,
    title = '',
    barEnd,
    onReset
  }: {
    room: Room
    remoteScreen?: HTMLVideoElement
    showInvite?: boolean
    title?: string
    barEnd?: Snippet
    onReset: () => void
  } = $props()

  const UUID = getUUIDv4()
  let zoomFactor = $state(1)
  let visualizerIsActive = $state(true)
  let connectionStringIsValid = $state<boolean | null>(null)
  let username = $state('')
  let foregroundColor = $state('#1a1a1a')
  let backgroundColor = $state('#ffffff')
  let inviteInFlight = false
  let inviteFormIsVisible = $state(false)
  let stageFullscreen = $state(false)
  let pointerNearEdge = $state(true)
  let openPeerId = $state<string | null>(null)
  let encryptionOpen = $state(false)
  let chatOpen = $state(false)
  let boardOpen = $state(false)
  let brokenAvatars = $state<string[]>([])
  let chatDraft = $state('')
  let chatThread = $state<HTMLDivElement | undefined>()
  let dragEnabled = $state(true)
  let dragging = $state(false)
  let dockMenuOpen = $state(false)
  let audioMenuOpen = $state(false)
  let cameraMenuOpen = $state(false)
  let dragMenuOpen = $state(false)
  let dockEdge = $state<'top' | 'bottom' | 'left' | 'right'>('bottom')
  let dragStartX = 0
  let dragStartY = 0
  let dragOriginX = 0
  let dragOriginY = 0

  const showVideo = $derived(!room.isPresenter || Boolean(room.sessionEndedReason))
  const showBrokenVideo = $derived(
    !room.isPresenter && (room.remoteDisplayActive === false || !room.remoteScreenActive),
  )
  const localGrant = $derived(room.localRemoteGrant)
  const controlling = $derived(Boolean(localGrant && (localGrant.mouse || localGrant.keyboard)))
  const controlFullscreen = $derived(stageFullscreen && controlling)
  const chromeHeld = $derived(
    Boolean(openPeerId) ||
      inviteFormIsVisible ||
      encryptionOpen ||
      room.remoteControlRequests.length > 0,
  )
  const chromeQuiet = $derived(stageFullscreen && !pointerNearEdge && !chromeHeld)
  const showPresenterLeft = $derived(
    room.presenterGone && !room.isPresenter && !room.sessionEndedReason,
  )
  const showControlWarning = $derived(
    Boolean(room.isPresenter && room.remoteControlCaps && !room.remoteControlCaps.emergencyHotkey),
  )
  const showRecord = $derived(
    room.isPresenter
      ? room.displayStreamActive || room.screenRecording
      : Boolean(room.recordRemoteScreen && (room.remoteScreenActive || room.screenRecording)),
  )
  const controllerStatus = $derived.by(() => {
    const state = room.activeRemoteController
    if (!room.isPresenter || !state) return null
    const name =
      room.peers.find((peer) => peer.id === state.peerId)?.username ?? state.peerId.slice(0, 8)
    return { name, mouse: state.mouse, keyboard: state.keyboard }
  })

  let pendingMove = $state<{ x: number; y: number } | null>(null)
  let moveFrame = 0
  let captureFocus = $state(false)
  let videoStage: HTMLDivElement | undefined = $state()

  const pointDetail = (point: { x: number; y: number } | null) =>
    point
      ? { x: Math.round(point.x * 1000) / 1000, y: Math.round(point.y * 1000) / 1000 }
      : null

  const contentPoint = (
    e: MouseEvent,
    opts?: { clamp?: boolean },
  ): { x: number; y: number } | null => {
    if (!remoteScreen) return null
    return pointInVideoContent(
      e.clientX,
      e.clientY,
      remoteScreen.getBoundingClientRect(),
      remoteScreen.videoWidth,
      remoteScreen.videoHeight,
      opts,
    )
  }

  const flushMove = (): void => {
    moveFrame = 0
    if (!pendingMove || !localGrant?.mouse) return
    room.sendRemotePointerMove(pendingMove.x, pendingMove.y)
    pendingMove = null
  }

  const queueMove = (e: MouseEvent): void => {
    if (!localGrant?.mouse) {
      onRemoteScreenMouseMove(e)
      return
    }
    const holding = e.buttons !== 0
    const point = contentPoint(e, { clamp: holding })
    if (!point) {
      debugLog.sample('remote-input', 'viewer pointer move dropped', {
        buttons: e.buttons,
        type: e.type,
      })
      return
    }
    debugLog.sample('remote-input', 'viewer pointer move', {
      type: e.type,
      buttons: e.buttons,
      ...pointDetail(point),
    })
    pendingMove = point
    if (!moveFrame) moveFrame = requestAnimationFrame(flushMove)
  }

  const buttonName = (button: number): 'left' | 'middle' | 'right' | 'back' | 'forward' | null => {
    if (button === 0) return 'left'
    if (button === 1) return 'middle'
    if (button === 2) return 'right'
    if (button === 3) return 'back'
    if (button === 4) return 'forward'
    return null
  }

  const videoIsFullscreen = (): boolean =>
    Boolean(videoStage && document.fullscreenElement === videoStage)

  const typingInPageField = (e: KeyboardEvent): boolean => {
    const target = e.target
    if (!(target instanceof HTMLElement)) return false
    const tag = target.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
  }

  const onRemotePointerDown = (e: PointerEvent): void => {
    if (!localGrant?.mouse && !localGrant?.keyboard) return
    captureFocus = true
    if (!localGrant?.mouse) return
    const name = buttonName(e.button)
    if (!name) return
    e.preventDefault()
    const target = e.currentTarget
    if (target instanceof HTMLElement) {
      try {
        target.setPointerCapture(e.pointerId)
      } catch {
        // Capture is best-effort so a drag still ends on pointerup/cancel.
      }
    }
    const point = contentPoint(e, { clamp: true })
    debugLog.info('remote-input', 'viewer pointer down', {
      button: name,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      buttons: e.buttons,
      captured: target instanceof HTMLElement && target.hasPointerCapture(e.pointerId),
      ...pointDetail(point),
    })
    if (point) {
      pendingMove = point
      flushMove()
    }
    room.sendRemotePointerButton(name, 'down')
  }

  const onRemotePointerUp = (e: PointerEvent): void => {
    if (!localGrant?.mouse) return
    const name = buttonName(e.button)
    if (!name) return
    e.preventDefault()
    debugLog.info('remote-input', 'viewer pointer up', {
      button: name,
      type: e.type,
      pointerId: e.pointerId,
      buttons: e.buttons,
      ...pointDetail(contentPoint(e, { clamp: true })),
    })
    room.sendRemotePointerButton(name, 'up')
  }

  const onLostPointerCapture = (e: PointerEvent): void => {
    debugLog.warn('remote-input', 'viewer lost pointer capture', {
      pointerId: e.pointerId,
      buttons: e.buttons,
    })
  }

  const onRemoteWheel = (e: WheelEvent): void => {
    if (!localGrant?.mouse) return
    e.preventDefault()
    room.sendRemoteWheel(e.deltaX, e.deltaY)
  }

  const onRemoteContextMenu = (e: MouseEvent): void => {
    if (localGrant?.mouse) e.preventDefault()
  }

  const onWindowKey = (e: KeyboardEvent, action: 'down' | 'up'): void => {
    const fullscreen = videoIsFullscreen()
    if (fullscreen && e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    if (!localGrant?.keyboard) return
    if (!fullscreen && !captureFocus) return
    if (!fullscreen && typingInPageField(e)) return
    forwardRemoteKey({
      action,
      code: e.code,
      location: e.location,
      repeat: e.repeat,
      modifiers: { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey }
    })
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  const forwardRemoteKey = (event: {
    action: 'down' | 'up'
    code: string
    location?: number
    repeat?: boolean
    modifiers?: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
  }): void => {
    room.sendRemoteKey(event)
  }

  const fieldIsFocused = (): boolean => {
    const target = document.activeElement
    if (!(target instanceof HTMLElement)) return false
    const tag = target.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
  }

  $effect(() => {
    void remoteScreen
    void videoStage
    void captureFocus
    const keyboardGrant = Boolean(localGrant?.keyboard)
    if (!keyboardGrant) captureFocus = false
    const down = (e: KeyboardEvent): void => {
      const capturing = keyboardGrant && (videoIsFullscreen() || captureFocus) && !fieldIsFocused()
      if (capturing) {
        if (videoIsFullscreen() && e.key === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        return
      }
      onWindowKey(e, 'down')
    }
    const up = (e: KeyboardEvent): void => {
      const capturing = keyboardGrant && (videoIsFullscreen() || captureFocus) && !fieldIsFocused()
      if (capturing) return
      onWindowKey(e, 'up')
    }
    let keyboardLock: 'all' | 'escape' | 'off' = 'off'
    const requestKeyboardLock = (mode: 'all' | 'escape' | 'off'): void => {
      if (mode === keyboardLock) return
      keyboardLock = mode
      if (mode === 'off') {
        navigator.keyboard?.unlock()
        return
      }
      const pending =
        mode === 'all' ? navigator.keyboard?.lock() : navigator.keyboard?.lock(['Escape'])
      void pending?.catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        console.error(error)
      })
    }
    let fullscreenWas = false
    let captureAlive = true
    let captureSyncQueued = false
    const applyCapture = (): void => {
      captureSyncQueued = false
      if (!captureAlive) return
      const fullscreen = videoIsFullscreen()
      if (fullscreen && !fullscreenWas) pointerNearEdge = true
      fullscreenWas = fullscreen
      stageFullscreen = fullscreen
      if (fullscreen) captureFocus = true
      const capturing = keyboardGrant && (fullscreen || captureFocus) && !fieldIsFocused()
      void window.KiwiApi.remoteControl.setLocalCapture(capturing)
      requestKeyboardLock(fullscreen ? (keyboardGrant ? 'all' : 'escape') : 'off')
    }
    const syncCapture = (): void => {
      if (captureSyncQueued) return
      captureSyncQueued = true
      queueMicrotask(applyCapture)
    }
    const unsubLocalKey = window.KiwiApi.remoteControl.onLocalKey((event) => {
      if (!localGrant?.keyboard) return
      forwardRemoteKey(event)
    })
    const offKeyDown = on(window, 'keydown', down as EventListener, { capture: true })
    const offKeyUp = on(window, 'keyup', up as EventListener, { capture: true })
    const offFullscreen = on(document, 'fullscreenchange', syncCapture)
    const offFocusIn = on(document, 'focusin', syncCapture)
    const offFocusOut = on(document, 'focusout', syncCapture)
    syncCapture()
    return (): void => {
      captureAlive = false
      unsubLocalKey()
      void window.KiwiApi.remoteControl.setLocalCapture(false)
      offKeyDown()
      offKeyUp()
      offFullscreen()
      offFocusIn()
      offFocusOut()
      navigator.keyboard?.unlock()
    }
  })

  onDestroy(() => {
    syncScopedNotifications('control:', [])
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  })

  $effect(() => {
    const items = room.remoteControlRequests.map((request) => ({
      tag: `control:${request.peerId}`,
      title: L.remote_control(),
      body: L.remote_control_request({ name: request.username }),
    }))
    syncScopedNotifications('control:', items)
  })

  $effect(() => {
    if (remoteScreen) room.setRemoteVideo(remoteScreen)
  })

  $effect(() => {
    if (room.isLive && remoteScreen?.srcObject) {
      void remoteScreen.play?.().catch(() => undefined)
    }
  })

  $effect(() => {
    const value = appState.hostUrl
    if (!showInvite || value === '') {
      connectionStringIsValid = null
      return
    }
    connectionStringIsValid = mayBeConnectionString(ConnectionType.PARTICIPANT, value)
  })

  $effect(() => {
    const kind = room.voteRejectedKind
    if (!kind) return
    room.clearVoteRejected()
    toast.show(
      'info',
      kind === 'kick'
        ? L.vote_remove_rejected()
        : kind === 'record'
          ? L.recording_vote_rejected()
          : L.vote_rejected(),
    )
  })

  const macTitleBar = isMacTitleBar()
  let sessionBar = $state<HTMLElement | null>(null)

  onMount(async () => {
    const settings = await window.KiwiApi.getSettings()
    username = settings.username
    foregroundColor = settings.foregroundColor
    backgroundColor = settings.backgroundColor
    const edge = settings.sessionDockEdge
    if (edge === 'top' || edge === 'bottom' || edge === 'left' || edge === 'right') dockEdge = edge
  })

  onMount(() => watchTitleBarColors(() => sessionBar))

  $effect(() => {
    const closePops = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-session-pop]')) return
      openPeerId = null
      encryptionOpen = false
      inviteFormIsVisible = false
      dockMenuOpen = false
      dragMenuOpen = false
      audioMenuOpen = false
      cameraMenuOpen = false
    }
    return on(window, 'pointerdown', closePops as EventListener)
  })

  const peerInitial = (name: string): string => {
    const trimmed = name.trim()
    return trimmed ? trimmed[0].toUpperCase() : '?'
  }

  const markAvatarBroken = (src: string): void => {
    if (!brokenAvatars.includes(src)) brokenAvatars = [...brokenAvatars, src]
  }

  const peerHasControl = (peerId: string): boolean =>
    Boolean(room.remoteControl[peerId]?.mouse || room.remoteControl[peerId]?.keyboard) ||
    (peerId === room.localPeerId && controlling)

  const setPeerControl = (peerId: string, next: { mouse: boolean; keyboard: boolean }): void => {
    if (next.mouse || next.keyboard) void room.grantRemoteControl(peerId, next)
    else void room.revokeRemoteControl(peerId, 'host')
  }

  const onStagePointerMove = (event: PointerEvent): void => {
    if (!stageFullscreen || !videoStage) {
      pointerNearEdge = true
      return
    }
    const rect = videoStage.getBoundingClientRect()
    const y = event.clientY - rect.top
    const x = event.clientX - rect.left
    pointerNearEdge =
      y < 88 || y > rect.height - 150 || x < 88 || x > rect.width - 88
  }

  const onStagePointerLeave = (): void => {
    if (stageFullscreen) pointerNearEdge = false
  }

  const onMicrophoneToggle = (): void => {
    room.ToggleMicrophone()
  }

  const onCameraToggle = async (): Promise<void> => {
    await room.ToggleCamera()
  }

  const onChatClick = (): void => {
    chatOpen = !chatOpen
  }

  const sendChatMessage = (): void => {
    const text = chatDraft.trim()
    if (!text) return
    room.sendChat(text)
    chatDraft = ''
  }

  const onChatSubmit = (event: SubmitEvent): void => {
    event.preventDefault()
    sendChatMessage()
  }

  const formatChatTime = (at: number): string =>
    new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const attachCamera = (
    node: HTMLVideoElement,
    stream: MediaStream,
  ): { update: (next: MediaStream) => void; destroy: () => void } => {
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
      },
    }
  }

  const cameraPlace = $derived(
    dockEdge === 'right' ? 'place-top-left' : dockEdge === 'top' ? 'place-bottom-right' : 'place-top-right',
  )

  const dockEdges = ['top', 'bottom', 'left', 'right'] as const

  const dockEdgeLabel = (edge: 'top' | 'bottom' | 'left' | 'right'): string => {
    if (edge === 'top') return L.dock_edge_top()
    if (edge === 'bottom') return L.dock_edge_bottom()
    if (edge === 'left') return L.dock_edge_left()
    return L.dock_edge_right()
  }

  const saveDockEdge = async (edge: 'top' | 'bottom' | 'left' | 'right'): Promise<void> => {
    dockEdge = edge
    dockMenuOpen = false
    await window.KiwiApi.patchSettings({ sessionDockEdge: edge })
  }

  const onVideoMouseDown = (event: MouseEvent): void => {
    if (!dragEnabled || controlling || !remoteScreen || event.button !== 0) return
    dragging = true
    dragStartX = event.clientX
    dragStartY = event.clientY
    const transform = getComputedStyle(remoteScreen).transform
    if (transform !== 'none') {
      const values = transform.split('(')[1]?.split(')')[0]?.split(',') ?? []
      dragOriginX = Number.parseFloat(values[4] ?? '0') || 0
      dragOriginY = Number.parseFloat(values[5] ?? '0') || 0
    } else {
      dragOriginX = 0
      dragOriginY = 0
    }
    remoteScreen.style.cursor = 'grabbing'
  }

  const resetVideoPosition = (): void => {
    dragging = false
    dragMenuOpen = false
    if (!remoteScreen) return
    remoteScreen.style.transform = ''
  }

  $effect(() => {
    const move = (event: MouseEvent): void => {
      if (!dragging || !remoteScreen) return
      const x = dragOriginX + (event.clientX - dragStartX)
      const y = dragOriginY + (event.clientY - dragStartY)
      remoteScreen.style.transform = `translate(${x}px, ${y}px)`
    }
    const up = (): void => {
      if (!dragging) return
      dragging = false
    }
    const offMove = on(document, 'mousemove', move as EventListener)
    const offUp = on(document, 'mouseup', up)
    return () => {
      offMove()
      offUp()
    }
  })

  $effect(() => {
    const video = remoteScreen
    if (!video || dragging) return
    video.style.cursor = dragEnabled && !controlling ? 'grab' : ''
  })

  $effect(() => {
    void room.chatMessages.length
    void chatOpen
    if (chatThread) chatThread.scrollTop = chatThread.scrollHeight
  })

  $effect(() => {
    const stage = videoStage
    if (!stage) return undefined
    const resetStageScroll = (): void => {
      if (stage.scrollLeft) stage.scrollLeft = 0
      if (stage.scrollTop) stage.scrollTop = 0
    }
    resetStageScroll()
    stage.addEventListener('scroll', resetStageScroll)
    return () => stage.removeEventListener('scroll', resetStageScroll)
  })

  const onDisplayStreamToggle = (): void => {
    room.ToggleDisplayStream()
  }

  const toggleRemoteCursors = (): void => {
    const next = !room.cursorsEnabled
    room.ToggleRemoteCursors(next)
  }

  const leaveFullscreen = async (): Promise<void> => {
    if (!document.fullscreenElement) return
    await document.exitFullscreen().catch(() => undefined)
  }

  const onLeaveClick = async (): Promise<void> => {
    await leaveFullscreen()
    try {
      await room.leave()
    } catch (error) {
      console.error(error)
    }
    onReset()
  }

  const onRequestPresent = async (): Promise<void> => {
    if (room.presentCapturePending) return
    const result = await room.requestToPresent()
    if (result === 'cooldown') toast.show('info', L.vote_cooldown())
    if (result === 'blocked') toast.show('info', L.vote_rejected())
    if (result === 'failed') toast.show('error', L.screen_share_failed())
  }

  const onRequestKick = async (peerId: string): Promise<void> => {
    const result = await room.requestKick(peerId)
    if (result === 'cooldown') toast.show('info', L.vote_remove_cooldown())
    if (result === 'blocked') toast.show('info', L.vote_remove_rejected())
  }

  const onChangeScreen = async (): Promise<void> => {
    const result = await room.changeScreen()
    if (result === 'failed') toast.show('error', L.screen_share_failed())
  }

  const recordRequestPending = $derived(
    room.activeVote?.kind === 'record' && room.activeVote.requesterId === room.localPeerId,
  )
  const recordLabel = $derived(
    recordRequestPending
      ? L.recording_vote_waiting()
      : room.screenRecording
        ? L.stop_recording()
        : L.record_screen(),
  )

  const onToggleRecording = async (): Promise<void> => {
    if (room.screenRecording) {
      await room.stopScreenRecording()
      return
    }
    const result = await room.requestScreenRecording()
    if (result === 'cooldown') toast.show('info', L.recording_vote_cooldown())
    if (result === 'blocked') toast.show('info', L.recording_vote_blocked())
  }

  $effect(() => {
    const notice = room.recordingNotice
    if (!notice) return
    if (notice === 'saved') toast.show('success', L.recording_saved())
    else toast.show('error', L.recording_failed())
    room.clearRecordingNotice()
  })

  let inviteAnotherButton: HTMLButtonElement | undefined = $state()
  let inviteAnotherTextLoading = $state('')

  const onCopyInvite = async (): Promise<void> => {
    inviteAnotherButton.disabled = true
    inviteAnotherTextLoading = 'generating...'
    if (inviteInFlight) return
    inviteInFlight = true
    try {
      const offer = await room.CreateHostUrl({ username })
      if (!offer) {
        toast.show('error', L.room_is_full())
      } else {
        toast.show('success', 'Invite copied to clipboard')
        void navigator.clipboard.writeText(offer)
        inviteFormIsVisible = true
      }
    } catch (error) {
      console.error(error)
      toast.show('error', L.connection_failed())
    } finally {
      inviteInFlight = false
      inviteAnotherButton.disabled = false
      inviteAnotherTextLoading = ''
    }
  }

  const onConnectInvite = async (): Promise<void> => {
    try {
      const data = await getDataFromKiwiUrl(appState.hostUrl)
      await room.Connect(data.rtcSessionDescription, { invite: data.invite })
      appState.hostUrl = ''
    } catch (error) {
      console.error(error)
      toast.show('error', connectThrownText(error))
    }
  }

  const onRemoteScreenDblClick = (): void => {
    room.PingRemoteCursor(room.localPeerId || 'cursor-' + UUID)
  }

  const onRemoteScreenMouseMove = (e: MouseEvent): void => {
    if (!remoteScreen || room.isPresenter) return
    const point = contentPoint(e)
    if (!point) return
    room.UpdateRemoteCursor({
      x: point.x,
      y: point.y,
      name: username,
      id: 'cursor-' + UUID,
      foregroundColor,
      backgroundColor
    })
  }

  const onFullscreenClick = async (): Promise<void> => {
    if (!videoStage) return
    if (document.fullscreenElement === videoStage) {
      await document.exitFullscreen()
      return
    }
    await videoStage.requestFullscreen()
    captureFocus = true
  }

  const onZoomInClick = (): void => {
    if (!remoteScreen) return
    zoomFactor += 0.1
    remoteScreen.style.scale = zoomFactor.toString()
  }

  const onZoomOutClick = (): void => {
    if (!remoteScreen) return
    if (zoomFactor <= 1) return
    zoomFactor -= 0.1
    remoteScreen.style.scale = zoomFactor.toString()
  }

</script>

{#snippet avatarFace(peerId: string, name: string, image: string | undefined)}
  {@const src = avatarImageUrl(image)}
  {#if src && !brokenAvatars.includes(src)}
    <img
      src={src}
      alt=""
      onerror={() => markAvatarBroken(src)}
    />
  {:else}
    {peerInitial(name)}
  {/if}
  <span class="peer-badges">
    {#if peerId === room.coordinatorId}
      <span class="peer-badge" title={L.coordinator()}>
        <i class="fa-solid fa-satellite-dish"></i>
      </span>
    {/if}
    {#if peerId === room.presenterId}
      <span class="peer-badge" title={L.presenter()}>
        <i class="fa-solid fa-display"></i>
      </span>
    {/if}
  </span>
{/snippet}

<div class="session">
  <header class="session-bar" class:mac={macTitleBar} bind:this={sessionBar}>
    <span class="session-title">{title}</span>
    <div class="session-bar-end">
      {#if room.e2eeActive && room.mediaE2eeActive}
        {#if room.verification}
          <div class="lock-wrap" data-session-pop>
            <button
              type="button"
              class="lock-chip"
              aria-expanded={encryptionOpen}
              onclick={() => (encryptionOpen = !encryptionOpen)}
            >
              <i class="fa-solid fa-lock"></i>
              <span>{L.e2ee_on()}</span>
            </button>
            {#if encryptionOpen}
              <div class="lock-pop">
                <p>
                  <strong>{L.verification_code()}:</strong>
                </p>
                <p class="verify-code">{room.verification.securityCode}</p>
                <p class="verify-help">{L.verification()}</p>
                <table class="verify-table">
                  <thead>
                    <tr>
                      <th>Peer ID</th>
                      <th>Fingerprint</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each room.verification.members as member (member.peerId)}
                      <tr>
                        <td>
                          {member.peerId.slice(0, 8)}
                          {member.peerId === room.localPeerId ? `(${L.you()})` : ''}
                        </td>
                        <td>{member.fingerprint}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}
          </div>
        {/if}
      {:else if room.e2eeActive}
        <span class="lock-chip is-bad">
          <i class="fa-solid fa-triangle-exclamation"></i>
          {L.e2ee_app_only()}
        </span>
      {:else}
        <span class="lock-chip is-warn">
          <i class="fa-solid fa-lock-open"></i>
          {L.e2ee_off()}
        </span>
      {/if}
      {@render barEnd?.()}
    </div>
    <WindowControls />
  </header>

  <div
    bind:this={videoStage}
    class="session-stage dock-{dockEdge}"
    class:chrome-quiet={chromeQuiet}
    class:control-fullscreen={controlFullscreen}
    role="region"
    aria-label={title || L.remote_screen()}
    onpointermove={onStagePointerMove}
    onpointerleave={onStagePointerLeave}
  >
    <video
      bind:this={remoteScreen}
      id="remote_screen"
      class="stage-video {room.sessionEndedReason ? 'is-ended' : ''} {showBrokenVideo || !showVideo ? 'is-off' : ''}"
      autoplay
      playsinline
      muted
      disablepictureinpicture
      ondblclick={onRemoteScreenDblClick}
      onmousedown={onVideoMouseDown}
      onmousemove={queueMove}
      onpointermove={queueMove}
      onpointerdown={onRemotePointerDown}
      onpointerup={onRemotePointerUp}
      onpointercancel={onRemotePointerUp}
      onlostpointercapture={onLostPointerCapture}
      onwheel={onRemoteWheel}
      oncontextmenu={onRemoteContextMenu}
    ></video>

    {#if room.cameraPreviews.length > 0}
      <div class="camera-strip {cameraPlace}" class:shift-for-chat={chatOpen}>
        {#each room.cameraPreviews as preview (preview.peerId)}
          {@const peer = room.peers.find((item) => item.id === preview.peerId)}
          <div class="camera-tile">
            <video autoplay playsinline muted use:attachCamera={preview.stream}></video>
            <span class="camera-name">
              {peer?.username ?? preview.peerId.slice(0, 8)}
              {preview.peerId === room.localPeerId ? ` (${L.you()})` : ''}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    <aside class="session-chat" class:is-open={chatOpen}>
      <header class="session-chat-bar">
        <h2>{L.chat()}</h2>
        <button
          type="button"
          class="dock-btn"
          title={L.cancel()}
          aria-label={L.cancel()}
          onclick={() => (chatOpen = false)}
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </header>
      {#if boardState.board}
        {@const chat = Object.values(boardState.board.dots).find((dot) => dot.kind === 'chat')}
        {#if chat}
          <BoardChat chatId={chat.id} />
        {:else}
          <div class="flex flex-1 items-center justify-center p-4 text-center opacity-70">
            <p>{L.board_chat_empty()}</p>
          </div>
        {/if}
      {:else}
        <div class="session-chat-thread" bind:this={chatThread}>
          {#each room.chatMessages as message (message.id)}
            <div class="call-message" class:is-local={message.from === room.localPeerId}>
              <div class="call-message-meta">
                <span>{message.name}</span>
                <time>{formatChatTime(message.at)}</time>
              </div>
              <p>{message.text}</p>
            </div>
          {/each}
        </div>
        <form class="call-compose" onsubmit={onChatSubmit}>
          <input
            class="session-input"
            bind:value={chatDraft}
            placeholder={L.chat_placeholder()}
            maxlength="2000"
          />
          <button class="session-btn session-btn-accent" type="submit">{L.send()}</button>
        </form>
      {/if}
    </aside>

    {#if showBrokenVideo}
      <div class="stage-broken" aria-hidden="true">
        <img src={brokenVideoUrl} alt="" />
      </div>
    {/if}

    {#if !showVideo}
      <div class="presenter-well">
        <div class="presenter-mark" aria-hidden="true">
          <i class="fa-solid fa-display"></i>
        </div>
        <p>
          {room.displayStreamActive ? L.streaming_your_display() : L.not_streaming_your_display()}
        </p>
        {#if !room.displayStreamActive}
          <button type="button" class="session-btn session-btn-accent" onclick={onChangeScreen}>
            {L.share_your_screen()}
          </button>
        {/if}
      </div>
    {/if}

    {#if showPresenterLeft}
      <p class="well-caption">{L.presenter_left()}</p>
    {/if}

    <div class="session-people">
      {#each room.peers as peer (peer.id)}
        {@const self = peer.id === room.localPeerId}
        <div class="peer" data-session-pop={self ? undefined : ''}>
          {#if self}
            <span
              class="peer-avatar {peerHasControl(peer.id) ? 'has-control' : ''}"
              style="background: {peer.backgroundColor}; color: {peer.foregroundColor}"
              title="{peer.username} ({L.you()})"
            >
              {@render avatarFace(peer.id, peer.username, peer.image)}
            </span>
          {:else}
            <button
              type="button"
              class="peer-avatar {peerHasControl(peer.id) ? 'has-control' : ''}"
              style="background: {peer.backgroundColor}; color: {peer.foregroundColor}"
              title={peer.username}
              aria-label={peer.username}
              aria-expanded={openPeerId === peer.id}
              onclick={() => (openPeerId = openPeerId === peer.id ? null : peer.id)}
            >
              {@render avatarFace(peer.id, peer.username, peer.image)}
            </button>
            {#if openPeerId === peer.id}
              <div class="peer-menu" role="menu">
                <p class="menu-name">{peer.username}</p>
                {#if room.isPresenter}
                  <label
                    class="menu-row"
                    title={room.windowShare ? L.fullscreen_pointer_only() : undefined}
                  >
                    <span>{L.remote_control_mouse()}</span>
                    <input
                      type="checkbox"
                      disabled={!room.displayStreamActive || room.windowShare}
                      checked={Boolean(room.remoteControl[peer.id]?.mouse)}
                      onchange={(e) => {
                        const mouse = e.currentTarget.checked
                        const keyboard = Boolean(room.remoteControl[peer.id]?.keyboard)
                        setPeerControl(peer.id, { mouse, keyboard })
                      }}
                    />
                  </label>
                  <label class="menu-row">
                    <span>{L.remote_control_keyboard()}</span>
                    <input
                      type="checkbox"
                      disabled={!room.displayStreamActive}
                      checked={Boolean(room.remoteControl[peer.id]?.keyboard)}
                      onchange={(e) => {
                        const keyboard = e.currentTarget.checked
                        const mouse = Boolean(room.remoteControl[peer.id]?.mouse)
                        setPeerControl(peer.id, { mouse, keyboard })
                      }}
                    />
                  </label>
                {:else}
                  {#if room.remoteControl[peer.id]?.mouse}
                    <p class="menu-status">
                      <i class="fa-solid fa-check"></i>
                      {L.remote_control_mouse()}
                    </p>
                  {/if}
                  {#if room.remoteControl[peer.id]?.keyboard}
                    <p class="menu-status">
                      <i class="fa-solid fa-check"></i>
                      {L.remote_control_keyboard()}
                    </p>
                  {/if}
                {/if}
                <button
                  type="button"
                  class="session-btn session-btn-quiet menu-remove"
                  aria-label={L.remove_from_session()}
                  disabled={Boolean(room.activeVote) || !room.canRequestKick(peer.id)}
                  onclick={() => onRequestKick(peer.id)}
                >
                  <i class="fa-solid fa-user-minus"></i>
                  {L.remove_from_session()}
                </button>
              </div>
            {/if}
          {/if}
        </div>
      {/each}
    </div>

    {#if room.identityChanged || room.emergencyStopMessage || showControlWarning || room.e2eeError}
      <div class="session-banner">
        {#if room.identityChanged}
          <div class="session-note">
            <p>{L.identity_changed()}</p>
          </div>
        {/if}
        {#if room.emergencyStopMessage}
          <div class="session-note is-danger">
            <p>{L.remote_control_emergency()}</p>
          </div>
        {/if}
        {#if showControlWarning && room.remoteControlCaps}
          <div class="session-note">
            <p>{L.remote_control_unavailable()}</p>
            {#if room.remoteControlCaps.backend === 'macos'}
              <MacSidecarPermissions
                embedded
                caps={room.remoteControlCaps}
                onRequest={(capability) => room.requestRemoteControlPermission(capability)}
              />
            {:else if room.remoteControlCaps.unavailableReason === 'evdev-permission'}
              <p class="session-note-detail">{L.remote_control_evdev_permission()}</p>
            {:else if room.remoteControlCaps.unavailableReason === 'accessibility-permission'}
              <button
                type="button"
                class="session-btn"
                onclick={() => room.requestRemoteControlPermission('post')}
              >
                {L.remote_control_request_permission()}
              </button>
            {/if}
          </div>
        {/if}
        {#if room.e2eeError}
          <div class="session-note is-danger">
            <p>{L.e2ee_off()}</p>
            <p class="session-note-detail">{room.e2eeError}</p>
          </div>
        {/if}
      </div>
    {/if}

    <div class="session-bottom edge-{dockEdge}">
      {#if room.remoteControlRequests.length > 0}
        <div class="session-requests">
          {#each room.remoteControlRequests as request (request.peerId)}
            <div class="session-card request-card">
              <p>{L.remote_control_request({ name: request.username })}</p>
              <div class="request-actions">
                <button
                  type="button"
                  class="session-btn"
                  disabled={room.windowShare}
                  title={room.windowShare ? L.fullscreen_pointer_only() : undefined}
                  onclick={() => room.grantRemoteControl(request.peerId, { mouse: true, keyboard: false })}
                >
                  {L.remote_control_allow_mouse()}
                </button>
                <button
                  type="button"
                  class="session-btn"
                  onclick={() => room.grantRemoteControl(request.peerId, { mouse: false, keyboard: true })}
                >
                  {L.remote_control_allow_keyboard()}
                </button>
                <button
                  type="button"
                  class="session-btn session-btn-accent"
                  disabled={room.windowShare}
                  title={room.windowShare ? L.fullscreen_pointer_only() : undefined}
                  onclick={() => room.grantRemoteControl(request.peerId, { mouse: true, keyboard: true })}
                >
                  {L.remote_control_allow_both()}
                </button>
                <button
                  type="button"
                  class="session-btn session-btn-quiet"
                  onclick={() => room.denyRemoteControlRequest(request.peerId)}
                >
                  {L.remote_control_deny()}
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}

      <div class="session-chrome">
        {#if controlling}
          <p class="session-status-line">
            {L.remote_control_controlling({ name: room.presenterUsername() || L.presenter() })}
            {#if localGrant?.mouse}· {L.remote_control_mouse()}{/if}
            {#if localGrant?.keyboard}· {L.remote_control_keyboard()}{/if}
          </p>
        {:else if controllerStatus}
          <p class="session-status-line">
            {L.remote_control_active()}:
            {controllerStatus.name}
            {#if controllerStatus.mouse}· {L.remote_control_mouse()}{/if}
            {#if controllerStatus.keyboard}· {L.remote_control_keyboard()}{/if}
            · {L.remote_control_emergency_hotkey({ hotkey: room.emergencyHotkeyLabel })}
          </p>
        {/if}

        <div class="session-dock">
          {#if room.isPresenter}
            <button
              type="button"
              class="dock-btn {room.displayStreamActive ? 'is-on' : 'is-danger'}"
              title={room.displayStreamActive ? L.streaming_your_display() : L.share_your_screen()}
              aria-label={room.displayStreamActive ? L.streaming_your_display() : L.share_your_screen()}
              onclick={() => (room.displayStreamActive ? onDisplayStreamToggle() : onChangeScreen())}
            >
              <i class="fa-solid fa-display"></i>
            </button>
            {#if room.displayStreamActive}
              <button
                type="button"
                class="dock-btn"
                title={L.change_screen()}
                aria-label={L.change_screen()}
                onclick={onChangeScreen}
              >
                <i class="fa-solid fa-repeat"></i>
              </button>
              <button
                type="button"
                class="dock-btn {room.cursorsEnabled ? 'is-on' : ''}"
                title={room.windowShare
                  ? L.fullscreen_pointer_only()
                  : room.cursorsEnabled
                    ? L.remote_cursors_enabled()
                    : L.remote_cursors_disabled()}
                aria-label={room.cursorsEnabled ? L.remote_cursors_enabled() : L.remote_cursors_disabled()}
                disabled={room.windowShare}
                onclick={toggleRemoteCursors}
              >
                <i class="fa-solid fa-arrow-pointer"></i>
              </button>
            {/if}
          {:else}
            <button
              type="button"
              class="dock-btn"
              title={L.request_to_present()}
              aria-label={L.request_to_present()}
              disabled={Boolean(room.activeVote) || room.presentCapturePending}
              onclick={onRequestPresent}
            >
              <i class="fa-solid fa-person-chalkboard"></i>
            </button>
            {#if room.remoteScreenActive}
              <button
                type="button"
                class="dock-btn {controlling ? 'is-on' : ''}"
                title={L.remote_control_request_button()}
                aria-label={L.remote_control_request_button()}
                disabled={Boolean(room.localRemoteGrant)}
                onclick={() => room.requestRemoteControl(true, true)}
              >
                <i class="fa-solid fa-computer-mouse"></i>
              </button>
            {/if}
          {/if}

          {#if showRecord}
            <button
              type="button"
              class="dock-btn {room.screenRecording ? 'is-danger is-live' : ''}"
              title={recordLabel}
              aria-label={recordLabel}
              disabled={recordRequestPending}
              onclick={onToggleRecording}
            >
              <i class="fa-solid {room.screenRecording ? 'fa-stop' : 'fa-circle'}"></i>
            </button>
          {/if}

          <div class="invite-anchor media-split" data-session-pop>
            <button
              type="button"
              class="dock-btn {room.microphoneActive ? 'is-on' : 'is-danger'}"
              title={room.microphoneActive ? L.microphone_active() : L.microphone_inactive()}
              aria-label={room.microphoneActive ? L.microphone_active() : L.microphone_inactive()}
              onclick={onMicrophoneToggle}
            >
              <span class="dock-mic">
                {#if room.microphoneActive}
                  <AudioVisualizer
                    className={visualizerIsActive ? '' : 'hidden'}
                    bind:visualizerIsActive
                    stream={room.GetAudioStream()}
                    generation={room.mediaState.microphoneTrackGeneration}
                  />
                  <i class="fa-solid fa-microphone {visualizerIsActive ? 'hidden' : ''}"></i>
                {:else}
                  <i class="fa-solid fa-microphone-slash"></i>
                {/if}
              </span>
            </button>
            <button
              type="button"
              class="dock-btn dock-btn-chevron {audioMenuOpen ? 'is-on' : ''}"
              title={L.media_devices()}
              aria-label={L.media_devices()}
              onclick={() => {
                audioMenuOpen = !audioMenuOpen
                cameraMenuOpen = false
              }}
            >
              <i class="fa-solid fa-chevron-up"></i>
            </button>
            {#if audioMenuOpen}
              <div class="invite-pop media-pop">
                <AudioDevicePicker
                  state={room.mediaState}
                  stream={room.GetAudioStream()}
                  onMicrophone={(deviceId) => void room.setMicrophoneDevice(deviceId)}
                  onOutput={(deviceId) => void room.setAudioOutputDevice(deviceId)}
                  onRefresh={() => void room.refreshMediaDevices()}
                  onUnlockLabels={() => void room.unlockMediaLabels()}
                />
              </div>
            {/if}
          </div>

          <div class="invite-anchor media-split" data-session-pop>
            <button
              type="button"
              class="dock-btn {room.cameraActive ? 'is-on' : ''}"
              title={room.cameraActive ? L.camera_on() : L.camera_off()}
              aria-label={room.cameraActive ? L.camera_on() : L.camera_off()}
              onclick={onCameraToggle}
            >
              <i class="fa-solid {room.cameraActive ? 'fa-video' : 'fa-video-slash'}"></i>
            </button>
            <button
              type="button"
              class="dock-btn dock-btn-chevron {cameraMenuOpen ? 'is-on' : ''}"
              title={L.camera_device()}
              aria-label={L.camera_device()}
              onclick={() => {
                cameraMenuOpen = !cameraMenuOpen
                audioMenuOpen = false
              }}
            >
              <i class="fa-solid fa-chevron-up"></i>
            </button>
            {#if cameraMenuOpen}
              <div class="invite-pop media-pop">
                <CameraDevicePicker
                  state={room.mediaState}
                  onCamera={(deviceId) => void room.setCameraDevice(deviceId)}
                  onEffect={(effect) => void room.setCameraEffect(effect)}
                  onQuality={(quality) => void room.setCameraEffectQuality(quality)}
                  onImport={() =>
                    void window.KiwiApi.importCameraBackground?.().then(async (imported) => {
                      if (!imported) return
                      await room.setCameraEffect({ mode: 'image', backgroundId: imported.id })
                      await room.refreshMediaDevices()
                    })}
                  onDelete={(backgroundId) =>
                    void window.KiwiApi.deleteCameraBackground?.(backgroundId).then(async () => {
                      if (
                        room.mediaState.cameraEffect.mode === 'image' &&
                        room.mediaState.cameraEffect.backgroundId === backgroundId
                      ) {
                        await room.setCameraEffect({ mode: 'none' })
                      }
                    })}
                  onRefresh={() => void room.refreshMediaDevices()}
                  onUnlockLabels={() => void room.unlockMediaLabels()}
                />
              </div>
            {/if}
          </div>

          {#if showVideo && !room.isPresenter}
            <span class="dock-sep"></span>
            <button
              type="button"
              class="dock-btn"
              title={L.zoom_out()}
              aria-label={L.zoom_out()}
              onclick={onZoomOutClick}
            >
              <i class="fa-solid fa-magnifying-glass-minus"></i>
            </button>
            <button
              type="button"
              class="dock-btn"
              title={L.zoom_in()}
              aria-label={L.zoom_in()}
              onclick={onZoomInClick}
            >
              <i class="fa-solid fa-magnifying-glass-plus"></i>
            </button>
            <button
              type="button"
              class="dock-btn dock-btn-fullscreen"
              title={stageFullscreen ? L.exit_fullscreen() : L.fullscreen()}
              aria-label={stageFullscreen ? L.exit_fullscreen() : L.fullscreen()}
              onclick={onFullscreenClick}
            >
              <i class="fa-solid {stageFullscreen ? 'fa-compress' : 'fa-expand'}"></i>
            </button>
          {/if}

          <span class="dock-sep"></span>
          {#if showVideo}
            <div class="invite-anchor" data-session-pop>
              <button
                type="button"
                class="dock-btn {dragMenuOpen ? 'is-on' : ''}"
                title={L.drag_picture()}
                aria-label={L.drag_picture()}
                aria-expanded={dragMenuOpen}
                onclick={() => {
                  dragMenuOpen = !dragMenuOpen
                  dockMenuOpen = false
                }}
              >
                <i class="fa-solid fa-hand"></i>
              </button>
              {#if dragMenuOpen}
                <div class="peer-menu dock-menu">
                  <button
                    type="button"
                    class="menu-row"
                    onclick={() => {
                      dragEnabled = !dragEnabled
                      dragMenuOpen = false
                    }}
                  >
                    {dragEnabled ? L.drag_disable() : L.drag_enable()}
                  </button>
                  <button type="button" class="menu-row" onclick={resetVideoPosition}>
                    {L.reset_position()}
                  </button>
                </div>
              {/if}
            </div>
          {/if}
          <button
            type="button"
            class="dock-btn {chatOpen ? 'is-on' : ''}"
            title={L.chat()}
            aria-label={L.chat()}
            aria-pressed={chatOpen}
            onclick={onChatClick}
          >
            <i class="fa-solid fa-comment"></i>
          </button>
          <button
            type="button"
            class="dock-btn {boardOpen ? 'is-on' : ''}"
            title={L.board_open()}
            aria-label={L.board_open()}
            aria-pressed={boardOpen}
            onclick={() => (boardOpen = !boardOpen)}
          >
            <i class="fa-solid fa-people-carry-box"></i>
          </button>
          <div class="invite-anchor" data-session-pop>
            <button
              type="button"
              class="dock-btn {dockMenuOpen ? 'is-on' : ''}"
              title={L.dock_edge()}
              aria-label={L.dock_edge()}
              aria-expanded={dockMenuOpen}
              onclick={() => {
                dockMenuOpen = !dockMenuOpen
                dragMenuOpen = false
              }}
            >
              <i class="fa-solid fa-border-all"></i>
            </button>
            {#if dockMenuOpen}
              <div class="peer-menu dock-menu">
                {#each dockEdges as edge (edge)}
                  <button
                    type="button"
                    class="menu-row"
                    onclick={() => saveDockEdge(edge)}
                  >
                    <span>{dockEdgeLabel(edge)}</span>
                    {#if dockEdge === edge}
                      <i class="fa-solid fa-check"></i>
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
          {#if showInvite && room.isCoordinator}
            <div class="invite-anchor" data-session-pop>
              <button
                type="button"
                class="dock-btn {inviteFormIsVisible ? 'is-on' : ''}"
                title={inviteAnotherTextLoading === '' ? L.invite_another() : inviteAnotherTextLoading}
                aria-label={inviteAnotherTextLoading === '' ? L.invite_another() : inviteAnotherTextLoading}
                bind:this={inviteAnotherButton}
                onclick={onCopyInvite}
              >
                <i class="fa-solid fa-user-plus"></i>
              </button>
              {#if inviteFormIsVisible}
                <div class="invite-pop">
                  <button
                    type="button"
                    class="session-btn session-btn-quiet"
                    aria-label={L.cancel()}
                    onclick={() => (inviteFormIsVisible = false)}
                  >
                    {L.cancel()}
                  </button>
                  <input
                    class="session-input {connectionStringIsValid === true
                      ? 'is-valid'
                      : connectionStringIsValid === false
                        ? 'is-invalid'
                        : ''}"
                    bind:value={appState.hostUrl}
                    type="text"
                    aria-label={L.participant_connection_string()}
                    placeholder={L.participant_connection_string()}
                  />
                  <button
                    type="button"
                    class="session-btn session-btn-accent"
                    aria-label={L.connect()}
                    title={L.connect()}
                    onclick={onConnectInvite}
                    disabled={!connectionStringIsValid}
                  >
                    <i class="fa-solid fa-plug"></i>
                  </button>
                </div>
              {/if}
            </div>
          {/if}

          <span class="dock-sep"></span>
          <button
            type="button"
            class="dock-btn is-danger"
            title={L.leave()}
            aria-label={L.leave()}
            onclick={onLeaveClick}
          >
            <i class="fa-solid fa-phone-slash"></i>
          </button>
        </div>
      </div>
    </div>

    {#if boardOpen && boardState.board}
      <div class="session-board">
        <BoardWorkspace compact onBack={() => (boardOpen = false)} />
      </div>
    {/if}

    <SessionEndedOverlay
      reason={room.sessionEndedReason}
      onDismiss={() => {
        room.dismissSessionEnded()
        onReset()
      }}
    />
  </div>
</div>

<PresenterVoteModal {room} />
