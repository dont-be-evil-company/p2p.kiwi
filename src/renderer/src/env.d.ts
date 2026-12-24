/// <reference types="svelte" />
/// <reference types="vite/client" />
import type { ElectronAPI } from '@electron-toolkit/preload'
import type { UpdateState } from '../../shared/updates'
import type { TrayStatus } from '../../shared/tray'

type IceServer = {
  urls: string
  username?: string
  credential?: string
}

type ScreenShareSource = {
  id: string
  name: string
  thumbnail: string
  appIcon: string | null
  isScreen: boolean
}

type CallChatMessage = {
  id: string
  from: string
  name: string
  text: string
  at: number
}

type CallPeerInfo = {
  id: string
  name: string
  foregroundColor: string
  backgroundColor: string
  cameraEnabled: boolean
  isLocal: boolean
}

type CallCameraMid = {
  mid: string
  peerId: string
}

type RemoteControlCapabilities = {
  pointerInjection: boolean
  keyboardInjection: boolean
  emergencyHotkey: boolean
  keyboardCapture: boolean
  backend?: string
  unavailableReason?:
    | 'unsupported'
    | 'accessibility-permission'
    | 'input-monitoring-permission'
    | 'uinput-permission'
    | 'evdev-permission'
    | 'hotkey-registration-failed'
  permissions?: {
    accessibility?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
    screenRecording?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
    inputMonitoring?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
  }
}

type EmergencyHotkey = {
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  key: 'Escape'
}

type KiwiApi = {
  toggleRemoteCursors: (state: boolean) => Promise<void>
  remoteCursorPing: (cursorId: string) => Promise<void>
  updateRemoteCursor: (state: {
    id: string
    name: string
    foregroundColor: string
    backgroundColor: string
    x: number
    y: number
    sourceId?: string
  }) => Promise<void>
  removeRemoteCursor: (peerId: string) => Promise<void>
  setShareDisplaySurface: (
    surface: string | undefined,
    width: number,
    height: number,
  ) => Promise<'monitor' | 'window' | 'browser' | null>
  remoteControl: {
    getCapabilities: () => Promise<RemoteControlCapabilities>
    arm: (grant: {
      mouse: boolean
      keyboard: boolean
      generation?: number
      sessionId?: string
      peerId?: string
    }) => Promise<void>
    disarm: () => Promise<void>
    pointerMove: (input: {
      generation: number
      seq: number
      x: number
      y: number
      sourceId?: string
    }) => Promise<void>
    pointerButton: (input: {
      generation: number
      seq: number
      button: 'left' | 'middle' | 'right' | 'back' | 'forward'
      action: 'down' | 'up'
    }) => Promise<void>
    wheel: (input: {
      generation: number
      seq: number
      deltaX: number
      deltaY: number
    }) => Promise<void>
    key: (input: {
      generation: number
      seq: number
      action: 'down' | 'up'
      code: string
      location?: number
      repeat?: boolean
      modifiers?: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
    }) => Promise<void>
    releaseAll: () => Promise<void>
    requestPermission: (capability?: 'post' | 'listen') => Promise<void>
    recheck: () => Promise<RemoteControlCapabilities>
    onEmergencyDisabled: (cb: (event: { reason: string }) => void) => () => void
    onStatusChanged: (cb: (event: unknown) => void) => () => void
    setLocalCapture: (enabled: boolean) => Promise<void>
    onLocalKey: (
      cb: (event: {
        action: 'down' | 'up'
        code: string
        location: number
        repeat: boolean
        modifiers: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
      }) => void,
    ) => () => void
  }
  updateSettings: (settings: {
    username: string
    language: string
    foregroundColor: string
    backgroundColor: string
    isMicrophoneEnabledOnConnect: boolean
    recordRemoteScreen?: boolean
    hardwareVideoAcceleration: boolean
    debugLogsEnabled: boolean
    e2eeEnabled?: boolean
    mediaE2eeEnabled?: boolean
    cameraDeviceId: string
    microphoneDeviceId: string
    iceServers: IceServer[]
    bonjourEnabled?: boolean
    bonjourServerUrl?: string
    emergencyHotkey?: EmergencyHotkey
    minimizeOnClose?: boolean
    sessionDockEdge?: 'top' | 'bottom' | 'left' | 'right'
    audioOutputDeviceId?: string
    cameraEffect?: import('../../shared/mediaSettings').CameraEffect
    cameraEffectQuality?: import('../../shared/mediaSettings').CameraEffectQuality
  }) => Promise<void>
  patchSettings: (patch: Record<string, unknown>) => Promise<unknown>
  patchMediaSettings: (patch: Record<string, unknown>) => Promise<unknown>
  getSettings: () => Promise<{
    username: string
    foregroundColor: string
    backgroundColor: string
    language: string
    isMicrophoneEnabledOnConnect: boolean
    recordRemoteScreen?: boolean
    hardwareVideoAcceleration: boolean
    debugLogsEnabled: boolean
    e2eeEnabled?: boolean
    mediaE2eeEnabled?: boolean
    cameraDeviceId: string
    microphoneDeviceId: string
    iceServers: IceServer[]
    bonjourEnabled?: boolean
    bonjourServerUrl?: string
    emergencyHotkey?: EmergencyHotkey
    minimizeOnClose?: boolean
    sessionDockEdge?: 'top' | 'bottom' | 'left' | 'right'
    audioOutputDeviceId?: string
    cameraEffect?: import('../../shared/mediaSettings').CameraEffect
    cameraEffectQuality?: import('../../shared/mediaSettings').CameraEffectQuality
    scriptsEnabled?: boolean
    scriptShellEnabled?: boolean
  }>
  setTrayStatus: (status: TrayStatus) => void
  setTitleBarColors?: (colors: { color: string; symbolColor: string }) => Promise<void>
  platform?: string
  getWindowState?: () => Promise<{ maximized: boolean; closable: boolean }>
  toggleMaximizeWindow?: () => Promise<void>
  closeWindow?: () => Promise<void>
  onWindowState?: (handler: (state: { maximized: boolean; closable: boolean }) => void) => () => void
  onTrayAction: (
    handler: (action: 'leave' | 'toggle-microphone' | 'toggle-cursors') => void,
  ) => () => void
  showOsNotification: (notice: { tag: string; title: string; body: string }) => void
  closeOsNotification: (tag: string) => void
  getAppVersion: () => Promise<string>
  getUpdateState: () => Promise<UpdateState>
  checkForUpdates: () => Promise<UpdateState>
  quitAndInstall: () => Promise<void>
  onUpdateState: (callback: (state: UpdateState) => void) => () => void
  hasRoutableIpv6: () => Promise<boolean>
  getDeviceIdentity: () => Promise<{ publicKey: string; fingerprint: string; privateKey: string }>
  onSelectScreenShareSource: (
    handler: (sources: ScreenShareSource[]) => Promise<string | null>,
  ) => void
  toggleCallOverlay: (open: boolean) => Promise<void>
  setCallOverlayVisible: (visible: boolean) => Promise<void>
  onCallOverlayClosed: (handler: () => void) => void
  onCallOverlayReady: (handler: () => void) => void
  onCallChatSend: (handler: (text: string) => void) => void
  onCallToggleCamera: (handler: () => void) => void
  onCallLoopAnswer: (handler: (sdp: RTCSessionDescriptionInit) => void) => void
  onCallLoopIce: (handler: (candidate: RTCIceCandidateInit) => void) => void
  sendCallLoopOffer: (sdp: RTCSessionDescriptionInit) => void
  sendCallLoopIce: (candidate: RTCIceCandidateInit) => void
  sendCallCameraMids: (mids: CallCameraMid[]) => void
  sendCallChat: (messages: CallChatMessage[]) => void
  sendCallPeers: (peers: CallPeerInfo[]) => void
  sendCallMediaState?: (state: unknown) => void
  sendCallMediaResult?: (result: unknown) => void
  onCallMediaCommand?: (handler: (request: import('../../shared/mediaTypes').CallMediaCommandRequest) => void) => void
  boards?: {
    list: () => Promise<
      Array<{
        boardId: string
        title: string
        createdAt: number
        lastModifiedAt: number
        lastModifiedBy: string
      }>
    >
    load: (boardId: string) => Promise<{
      board: unknown
      yjsUpdate: Uint8Array | null
      historyIndex: { snapshots: Array<{ id: string; at: number; by: string; label: string }> }
    } | null>
    save: (payload: {
      board: unknown
      yjsUpdate?: Uint8Array | null
      historyIndex?: { snapshots: Array<{ id: string; at: number; by: string; label: string }> }
    }) => Promise<void>
    delete: (boardId: string) => Promise<void>
    writeBlob: (boardId: string, hash: string, bytes: Uint8Array) => Promise<void>
    readBlob: (boardId: string, hash: string) => Promise<Uint8Array | null>
    writeHistory: (boardId: string, snapshotId: string, board: unknown) => Promise<void>
    readHistory: (boardId: string, snapshotId: string) => Promise<unknown>
    export: (boardId: string) => Promise<string | null>
    import: (actorId: string) => Promise<{
      boardId: string
      title: string
      createdAt: number
      lastModifiedAt: number
      lastModifiedBy: string
    } | null>
  }
  listCameraBackgrounds?: () => Promise<Array<{ id: string; name: string }>>
  loadCameraBackground?: (
    backgroundId: string,
  ) => Promise<{ mimeType: string; bytes: ArrayBuffer } | null>
  importCameraBackground?: () => Promise<{ id: string; name: string } | null>
  deleteCameraBackground?: (backgroundId: string) => Promise<void>
  bonjour: {
    login: () => Promise<void>
    logout: () => Promise<void>
    me: () => Promise<{
      userId: string
      username: string | null
      acceptRequestsUntil: string | null
      acceptCallJoins: boolean
      devicePublicKey: string | null
      image: string | null
    } | null>
    claimUsername: (username: string) => Promise<unknown>
    setAcceptRequests: (enabled: boolean) => Promise<{ acceptRequestsUntil: string | null }>
    setAcceptCallJoins: (enabled: boolean) => Promise<{ acceptCallJoins: boolean }>
    contacts: () => Promise<
      Array<{
        userId: string
        username: string
        devicePublicKey: string | null
        presence: 'available' | 'busy' | 'offline'
        acceptCallJoins: boolean
        image: string | null
      }>
    >
    incoming: () => Promise<Array<{ id: string; fromUserId: string; username: string }>>
    outgoing: () => Promise<Array<{ id: string; toUserId: string; username: string }>>
    request: (username: string) => Promise<unknown>
    retract: (requestId: string) => Promise<unknown>
    respond: (requestId: string, action: 'accept' | 'decline') => Promise<unknown>
    ignore: (requestId: string) => Promise<unknown>
    unignore: (userId: string) => Promise<unknown>
    ignored: () => Promise<Array<{ userId: string; username: string }>>
    removeContact: (peerId: string) => Promise<unknown>
    lists: () => Promise<Array<{ id: string; name: string; memberIds: string[] }>>
    createList: (name: string) => Promise<unknown>
    renameList: (listId: string, name: string) => Promise<unknown>
    deleteList: (listId: string) => Promise<unknown>
    addListMember: (listId: string, peerId: string) => Promise<unknown>
    removeListMember: (listId: string, peerId: string) => Promise<unknown>
    createInvite: () => Promise<{ id: string; token: string; expiresAt: string }>
    listInvites: () => Promise<Array<{ id: string; token: string; expiresAt: string }>>
    revokeInvite: (id: string) => Promise<unknown>
    redeemInvite: (token: string) => Promise<{
      callId: string
      expiresAt: string
      peer: { userId: string; username: string | null; devicePublicKey: string }
    }>
    trackInviteCall: (callId: string) => Promise<void>
    startCall: (peerId: string, kind: 'start' | 'join') => Promise<{ callId: string }>
    acceptCall: (callId: string) => Promise<unknown>
    rejectCall: (callId: string) => Promise<unknown>
    hangup: (callId: string) => Promise<unknown>
    deviceKeyHeld: (peerId: string, publicKey: string) => Promise<boolean>
    confirmDeviceKey: (
      peerId: string,
      publicKey: string,
    ) => Promise<Array<{
      callId?: string
      senderId?: string
      signalType?: string
      plain: {
        type: 'offer' | 'answer' | 'ice' | 'mls-invite' | 'hangup'
        sdp?: RTCSessionDescriptionInit
        candidate?: RTCIceCandidateInit
        invite?: { roomId: string; bootstrapSecret: string; coordinatorPublicKey: string } | null
      }
    }> | null>
    signal: (
      callId: string,
      type: string,
      peerPublicKey: string,
      payload: unknown,
    ) => Promise<unknown>
    setPresence: (status: 'available' | 'busy' | 'offline') => Promise<void>
    onAuth: (handler: (me: unknown) => void) => void
    onEvent: (handler: (event: unknown) => void) => void
  }
  onKiwiCommand?: (
    handler: (command: { id: number; op: string; args: Record<string, unknown> }) => void,
  ) => void
  kiwiCommandResult?: (result: {
    id: number
    ok: boolean
    value?: unknown
    error?: string
  }) => void
  runHook?: (event: string, context: Record<string, unknown>) => Promise<unknown[]>
}

type CallApi = {
  ready: () => void
  sendChat: (text: string) => void
  sendAnswer: (sdp: RTCSessionDescriptionInit) => void
  sendIce: (candidate: RTCIceCandidateInit) => void
  toggleCamera: () => void
  onChat: (handler: (messages: CallChatMessage[]) => void) => void
  onPeers: (handler: (peers: CallPeerInfo[]) => void) => void
  onOffer: (handler: (sdp: RTCSessionDescriptionInit) => void) => void
  onIce: (handler: (candidate: RTCIceCandidateInit) => void) => void
  onCameraMids: (handler: (mids: CallCameraMid[]) => void) => void
  onRequestSync: (handler: () => void) => void
  sendMediaCommand: (request: unknown) => void
  onMediaState: (handler: (state: unknown) => void) => void
  onMediaResult: (handler: (result: unknown) => void) => void
}

declare global {
  interface Navigator {
    keyboard?: {
      lock: (keyCodes?: string[]) => Promise<void>
      unlock: () => void
    }
  }
  interface Window {
    electron: ElectronAPI
    KiwiApi: KiwiApi
    CallApi: CallApi
  }
}

declare module '*.mp3?url' {
  const src: string
  export default src
}

export {}
