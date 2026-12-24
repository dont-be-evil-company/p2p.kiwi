import type { CallChatMessage, CallPeerInfo } from '../callTypes'
import type { RemoteCursorData, SettingsData } from '../types'
import type { RTCSessionDescriptionOptions } from '../Utils'
import {
  ConnectionType,
  answerDescriptionForRemote,
  cloneSessionDescription,
  getConnectionString,
  pruneRedundantIceCandidates,
  getUUIDv4,
  isUnusableIpv6IceCandidate,
  cloneForIpc,
} from '../Utils'
import { getRTCPeerConnectionConfig } from '../Config'
import { appState } from '../appState.svelte'
import {
  CHAT_MAX_MESSAGES,
  MAX_PEERS,
  PENDING_INVITE_TTL_MS,
  VOTE_COOLDOWN_MS,
  VOTE_TIMEOUT_MS,
  ICE_DISCONNECT_GRACE_MS,
  truncateChatText,
} from './constants'
import type { ControlMessage, HelloCrypto, RosterPeer } from './controlProtocol'
import { avatarImageUrl } from './avatarImage'
import {
  PROTOCOL_VERSION,
  domainForControl,
  parseControlMessage,
  serializeControlMessage,
  shouldEncryptControl,
} from './controlProtocol'
import {
  parseRemoteInputMessage,
  serializeRemoteInputMessage,
  type RemoteControlGrant,
  type RemoteControlRevokeReason,
  type RemoteInputMessage,
} from './remoteInputProtocol'
import {
  acceptSeq,
  activeController,
  dropPeerRemoteControl,
  getPeerRemoteControl,
  authorizeRemoteInput,
  grantRemoteControlState,
  inputMatchesGrant,
  requestRemoteControlState,
  revokeAllRemoteControlState,
  revokeRemoteControlState,
  takeRemoteKeyEdge,
  type RemoteControlMap,
  type SeqTracker,
} from './remoteControlState'
import { createSerialQueue } from './serialQueue'
import { DEFAULT_EMERGENCY_HOTKEY, formatEmergencyHotkey } from './emergencyHotkey'
import { isPortableKeyCode } from './portableKeys'
import { CallLoopback } from './callLoopback'
import { PeerLink } from './peerLink'
import { AdaptiveController, SpeechActivity, initialCpuGuard, stepCpuGuard } from './adaptive'
import type { CpuGuardState } from './adaptive'
import {
  answersMatchOffer,
  authorizeControl,
  canStartKick,
  canStartVote,
  castVote,
  displayCaptureReady,
  nextCoordinator,
  pickRemoteCameraAndDisplay,
  resumeVote,
  routeMeshSignal,
  sessionEndedReasonAfterDeparture,
  startVote,
  uniquePeersById,
  voteOutcome,
  type ControlAuthContext,
  type SessionEndedReason,
  type VoteKind,
  type VoteState,
} from './roomLogic'
import {
  candidateSummary,
  connectionFailureForState,
  summarizeIceFailure,
  type IceFailureReason,
} from './iceFailure'
import { playSessionEndedSound } from './sessionEndedSound'
import { playCursorPingSound } from './cursorPingSound'
import {
  ScreenRecorder,
  downloadRecording,
  type ScreenRecordingNotice,
  type ScreenRecordingStart,
} from './screenRecorder'
import {
  dropPlaintextInbound,
  encryptionRequired,
  outboundCryptoAction,
  shouldPrepareJoinerCrypto,
} from './e2eePolicy'
import { debugLog, summarizePc, summarizeSdp } from '../debugLog.svelte'
import { boardState } from '../board/boardState.svelte'
import { boardSessionSync } from '../board/sessionSync'
import {
  credentialPeerId,
  fingerprintFromPublicKey,
  RoomCrypto,
  type DeviceIdentity,
  type HandshakeAccept,
  type VerificationInfo,
} from '../crypto/roomCrypto'
import { MediaE2EE } from '../crypto/mediaE2ee'
import { LocalMediaController } from './media/localMediaController.svelte'
import { mediaSettingsFromUnknown } from '../../../shared/mediaSettings'
import type { CallMediaCommandRequest, LocalMediaState } from '../../../shared/mediaTypes'
import { emptyLocalMediaState } from '../../../shared/mediaTypes'
import type { CameraEffect, CameraEffectQuality } from '../../../shared/mediaSettings'
import { supportsEncodedTransform } from '../crypto/sframe'
import {
  CRYPTO_PROTOCOL_VERSION,
  defaultCryptoCapabilities,
  fromBase64Url,
  toBase64Url,
} from '../crypto/constants'
import { bytesEqual } from '../crypto/bytes'
import { randomInviteCrypto, type InviteCrypto } from '../crypto/invite'
import {
  deriveInviteMacKey,
  digestBytes,
  encodeProofTranscript,
  signDeviceProof,
  signInviteProof,
  verifyDeviceProof,
  verifyInviteProof,
} from '../crypto/inviteProof'
import {
  acceptRemoteProof,
  bindPeer,
  claimHello,
  closeAuth,
  markLocalProofSent,
  noteApplicationReady,
  noteMembership,
  noteRemoteDigest,
  openPeerAuth,
  type PeerAuth,
} from './peerAuth'
import {
  admitKeyPackage,
  dropLinkPackages,
  enqueueKeyPackage,
  HANDSHAKE_QUEUE_CAP,
  keyPackageAwaitingAuth,
  packagesForLink,
  type PendingKeyPackage,
} from './mlsAdmission'
import { controlPermitted, controlShouldWait } from './controlGate'
import {
  bodyToFrame,
  chunkMlsFrame,
  frameBodyBytes,
  MlsAssembler,
  type MlsFrame,
} from '../crypto/mlsWire'
import {
  cloneBonjourPayload,
  type BonjourSignalPayload,
  type BonjourSignalSend,
  type SignalingTransportKind,
} from './bonjourSignal'

const errorHandler = (e: unknown): void => {
  console.error(e)
  debugLog.error('room', 'unhandled error', e)
}

export type RoomPeer = RosterPeer

export class Room {
  connectionState = $state('disconnected')
  connectionFailure = $state<IceFailureReason | null>(null)
  sessionEndedReason = $state<SessionEndedReason | null>(null)
  presenterGone = $state(false)
  isLive = $state(false)
  localPeerId = $state('')
  coordinatorId = $state('')
  presenterId = $state('')
  peers = $state<RoomPeer[]>([])
  displayStreamActive = $state(false)
  screenRecording = $state(false)
  recordRemoteScreen = $state(false)
  recordingNotice = $state<ScreenRecordingNotice | null>(null)
  remoteScreenActive = $state(false)
  /** Null until the presenter reports it. False means they paused the picture. */
  remoteDisplayActive = $state<boolean | null>(null)
  presentCapturePending = $state(false)
  microphoneActive = $state(false)
  cameraActive = $state(false)
  cursorsEnabled = $state(false)
  shareSurface = $state<'monitor' | 'window' | 'browser' | null>(null)
  hasAudioInput = $state(false)
  mediaState = $state<LocalMediaState>(emptyLocalMediaState())
  activeVote = $state<VoteState | null>(null)
  localVoteCast = $state<boolean | null>(null)
  voteRejectedKind = $state<VoteKind | null>(null)
  chatMessages = $state<CallChatMessage[]>([])
  cameraPreviews = $state<Array<{ peerId: string; stream: MediaStream }>>([])
  e2eeActive = $state(false)
  mediaE2eeActive = $state(false)
  e2eeRequired = $state(false)
  identityChanged = $state(false)
  verification = $state<VerificationInfo | null>(null)
  e2eeError = $state<string | null>(null)
  bonjourCallId = $state<string | null>(null)
  signalingKind = $state<SignalingTransportKind>('kiwi')
  remoteControl = $state<RemoteControlMap>({})
  remoteControlCaps = $state<{
    pointerInjection: boolean
    keyboardInjection: boolean
    emergencyHotkey: boolean
    keyboardCapture?: boolean
    backend?: string
    unavailableReason?: string
    permissions?: {
      accessibility?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
      screenRecording?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
      inputMonitoring?: 'unknown' | 'granted' | 'denied' | 'unavailable' | 'restart-required'
    }
  } | null>(null)
  emergencyStopMessage = $state<string | null>(null)
  emergencyHotkeyLabel = $state(formatEmergencyHotkey(DEFAULT_EMERGENCY_HOTKEY))

  private remoteVideo: HTMLVideoElement | null = null
  private audioStream: MediaStream | null = null
  private displayStream: MediaStream | null = null
  private pendingDisplayStream: MediaStream | null = null
  private cameraStream: MediaStream | null = null
  private cameraSendStreamId = ''
  private localMedia: LocalMediaController | null = null
  private userSettings: SettingsData | null = null
  private username = ''
  private foregroundColor = '#1a1a1a'
  private backgroundColor = '#ffffff'
  private links = new Map<string, PeerLink>()
  private selectedPairLogged = new WeakSet<PeerLink>()
  private remoteVideoStreams = new Map<string, MediaStream>()
  private remoteVideoByStreamId = new Map<string, { peerId: string; stream: MediaStream }>()
  private remoteCameraState = new Map<string, { enabled: boolean; streamId: string }>()
  private remoteCameraStreams = new Map<string, MediaStream>()
  private remoteCameraStreamIds = new Map<string, string>()
  private remoteAudioElements = new Map<string, HTMLAudioElement>()
  private screenRecorder: ScreenRecorder | null = null
  private recordingFromPresenter = false
  private recordingVideoTrack: MediaStreamTrack | null = null
  private recordingStop: Promise<void> | null = null
  private readonly onRecordedTrackEnded = (): void => {
    void this.stopScreenRecording()
  }
  private iceGraceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private voteTimer: ReturnType<typeof setTimeout> | null = null
  private emergencyNoticeTimer: ReturnType<typeof setTimeout> | null = null
  private cooldownUntil = 0
  private closing = new Set<string>()
  private quietClose = false
  private handshakeKey: string | null = null
  private lastCopiedPendingId: string | null = null
  private callIpcBound = false
  private overlayOpen = false
  private lastOverlayPeers = ''
  private lastOverlayChat = ''
  private lastOverlayMedia = ''
  private lastOverlaySources = ''
  private readonly loopback = new CallLoopback()
  private crypto: RoomCrypto | null = null
  private mediaE2ee: MediaE2EE | null = null
  private identity: DeviceIdentity | null = null
  private invite: InviteCrypto | null = null
  private macKey: CryptoKey | null = null
  private auths = new Map<string, PeerAuth>()
  private helloProfiles = new Map<
    string,
    { username: string; foregroundColor: string; backgroundColor: string; image?: string }
  >()
  private localBonjourUserId: string | null = null
  private bonjourImages = new Map<string, string>()
  private queuedHelloAuth = new Map<string, Extract<ControlMessage, { t: 'hello-auth' }>[]>()
  private usedProofs = new Set<string>()
  private deviceKeys = new Map<string, Uint8Array>()
  private seenFingerprints = new Map<string, string>()
  private pendingKeyPackages: PendingKeyPackage[] = []
  private earlyKeyPackages = new Map<
    string,
    Array<{ from: string; bytes: Uint8Array; fingerprint?: string }>
  >()
  private earlyControl = new Map<string, ControlMessage[]>()
  private roomGeneration = 0
  private authorizedRemovals = new Set<string>()
  private rosterRolesAccepted = false
  private acceptedPresenterId: string | null = null
  private deferredVoteResult: Extract<ControlMessage, { t: 'vote-result' }> | null = null
  private deferredPresenterId: string | null = null
  private pendingE2ee = new Map<PeerLink, ControlMessage[]>()
  private pendingOutbound: Array<{ msg: ControlMessage; to: string | null }> = []
  private addingMembers = new Set<string>()
  private mlsAssembler = new MlsAssembler()
  private mlsTail: Promise<void> = Promise.resolve()
  private bonjourSend: BonjourSignalSend | null = null
  private bonjourCallIds = new Set<string>()
  private linkCallId = new Map<PeerLink, string>()
  private pendingBonjourIce = new Map<string, RTCIceCandidateInit[]>()
  private pendingBonjourOffer = new Map<string, BonjourSignalPayload>()
  private pendingBonjourIceOut = new Map<string, RTCIceCandidateInit[]>()
  private bonjourLocalSdpSent = new Set<string>()
  private inboundRemoteSeq: SeqTracker = {}
  private outboundMotionSeq = 0
  private outboundActionSeq = 0
  private pressedRemoteKeys = new Set<string>()
  private pressedRemoteButtons = new Set<string>()
  private outboundActionQueue = createSerialQueue((error) => {
    debugLog.error('room', 'remote-input action send failed', error)
  })
  private outboundButtonQueue = createSerialQueue((error) => {
    debugLog.error('room', 'remote-input button send failed', error)
  })
  private inboundActionQueue = createSerialQueue((error) => {
    debugLog.error('room', 'remote-input action recv failed', error)
  })
  private remoteControlUnsub: Array<() => void> = []
  private adaptiveControllers = new Map<PeerLink, AdaptiveController>()
  private speechActivity = new SpeechActivity()
  private cpuGuardState: CpuGuardState = initialCpuGuard()

  get isCoordinator(): boolean {
    return this.localPeerId !== '' && this.localPeerId === this.coordinatorId
  }

  get isPresenter(): boolean {
    return this.localPeerId !== '' && this.localPeerId === this.presenterId
  }

  get windowShare(): boolean {
    return this.shareSurface === 'window' || this.shareSurface === 'browser'
  }

  get localRemoteGrant(): {
    mouse: boolean
    keyboard: boolean
    generation: number
    grantId: string
  } | null {
    const state = this.remoteControl[this.localPeerId]
    if (!state?.grantId || (!state.mouse && !state.keyboard)) return null
    return {
      mouse: state.mouse,
      keyboard: state.keyboard,
      generation: state.generation,
      grantId: state.grantId,
    }
  }

  get activeRemoteController(): { peerId: string; mouse: boolean; keyboard: boolean } | null {
    const active = activeController(this.remoteControl)
    if (!active) return null
    return { peerId: active.peerId, mouse: active.state.mouse, keyboard: active.state.keyboard }
  }

  get remoteControlRequests(): Array<{
    peerId: string
    username: string
    mouse: boolean
    keyboard: boolean
  }> {
    if (!this.isPresenter) return []
    return Object.entries(this.remoteControl)
      .filter(([, state]) => state.requestedMouse || state.requestedKeyboard)
      .map(([peerId, state]) => ({
        peerId,
        username: this.peers.find((peer) => peer.id === peerId)?.username ?? peerId.slice(0, 8),
        mouse: state.requestedMouse,
        keyboard: state.requestedKeyboard,
      }))
  }

  presenterUsername(): string {
    return this.peers.find((peer) => peer.id === this.presenterId)?.username ?? ''
  }

  get remotePeerCount(): number {
    return this.establishedRemoteIds().length
  }

  setRemoteVideo(video: HTMLVideoElement | null): void {
    this.remoteVideo = video
    this.attachPresenterVideo()
  }

  HasAudioInput(): boolean {
    return this.audioStream !== null && this.audioStream.getAudioTracks().length > 0
  }

  GetAudioStream(): MediaStream | null {
    return this.audioStream
  }

  IsMicrophoneActive(): boolean {
    return this.microphoneActive
  }

  IsConnected(): boolean {
    return this.establishedRemoteIds().some((id) => {
      const link = this.links.get(id)
      return link?.connectionState === 'connected' || link?.iceConnectionState === 'connected'
    })
  }

  ToggleMicrophone(): void {
    if (this.e2eeFailClosed() && !this.mediaE2ee) {
      debugLog.warn('room', 'refusing plaintext microphone; e2ee required')
      return
    }
    const next = !this.microphoneActive
    void this.setMicrophoneEnabled(next)
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    if (this.e2eeFailClosed() && !this.mediaE2ee && enabled) {
      debugLog.warn('room', 'refusing plaintext microphone; e2ee required')
      return
    }
    await this.localMedia?.setMicrophoneEnabled(enabled)
    this.microphoneActive = enabled && this.HasAudioInput()
    this.applyMicrophonePublication()
  }

  ToggleDisplayStream(): void {
    if (!this.displayStream) return
    if (this.e2eeFailClosed() && !this.mediaE2ee) {
      debugLog.warn('room', 'refusing plaintext display; e2ee required')
      return
    }
    for (const track of this.displayStream.getVideoTracks()) {
      track.enabled = !track.enabled
    }
    this.displayStreamActive = this.displayStream.getVideoTracks().some((track) => track.enabled)
    this.broadcastDisplayState()
    if (!this.displayStreamActive) {
      this.ToggleRemoteCursors(false)
      void this.revokeAllRemoteControl('sharing-stopped')
    }
  }

  clearRecordingNotice(): void {
    this.recordingNotice = null
  }

  async startScreenRecording(): Promise<ScreenRecordingStart> {
    if (this.screenRecording || this.recordingStop) return 'started'
    if (!this.isPresenter && !this.recordRemoteScreen) return 'unavailable'
    const track = this.screenRecordingSource()
    if (!track) {
      this.recordingNotice = 'failed'
      return 'unavailable'
    }
    const recorder = new ScreenRecorder()
    try {
      recorder.start(track)
      for (const [peerId, audio] of this.remoteAudioElements) {
        const stream = audio.srcObject
        if (stream instanceof MediaStream) recorder.setPeerAudio(peerId, stream)
      }
    } catch (error) {
      debugLog.warn('room', 'screen recording failed to start', error)
      try {
        await recorder.stop()
      } catch {
        // The recorder may not have started.
      }
      this.recordingNotice = 'failed'
      return 'failed'
    }
    this.screenRecorder = recorder
    this.recordingFromPresenter = this.isPresenter
    this.recordingVideoTrack = track
    this.screenRecording = true
    track.addEventListener('ended', this.onRecordedTrackEnded)
    return 'started'
  }

  async stopScreenRecording(): Promise<void> {
    if (this.recordingStop) return this.recordingStop
    if (!this.screenRecorder) {
      this.screenRecording = false
      return
    }
    const task = this.finishScreenRecording()
    this.recordingStop = task
    try {
      await task
    } finally {
      if (this.recordingStop === task) this.recordingStop = null
    }
  }

  private screenRecordingSource(): MediaStreamTrack | null {
    const stream = this.isPresenter ? this.displayStream : this.presenterDisplayStream()
    if (!stream) return null
    return stream.getVideoTracks().find((track) => track.readyState === 'live') ?? null
  }

  private syncRecordingAudio(peerId: string, stream: MediaStream | null): void {
    try {
      this.screenRecorder?.setPeerAudio(peerId, stream)
    } catch (error) {
      debugLog.warn('room', 'screen recording audio mix failed', error)
    }
  }

  private async finishScreenRecording(): Promise<void> {
    const recorder = this.screenRecorder
    const track = this.recordingVideoTrack
    this.screenRecorder = null
    this.recordingVideoTrack = null
    track?.removeEventListener('ended', this.onRecordedTrackEnded)
    const keep = this.recordingFromPresenter || this.recordRemoteScreen
    this.recordingFromPresenter = false
    if (!recorder) {
      this.screenRecording = false
      return
    }
    try {
      const blob = await recorder.stop()
      if (blob.size > 0 && keep) {
        downloadRecording(blob)
        this.recordingNotice = 'saved'
      } else if (blob.size === 0) {
        this.recordingNotice = 'failed'
      }
    } catch (error) {
      debugLog.warn('room', 'screen recording failed', error)
      this.recordingNotice = 'failed'
    } finally {
      this.screenRecording = false
    }
  }

  private showEmergencyNotice(): void {
    this.emergencyStopMessage = 'Remote control disabled by host hotkey'
    if (this.emergencyNoticeTimer) clearTimeout(this.emergencyNoticeTimer)
    this.emergencyNoticeTimer = setTimeout(() => {
      this.emergencyNoticeTimer = null
      this.emergencyStopMessage = null
    }, 5000)
  }

  private clearEmergencyNotice(): void {
    if (this.emergencyNoticeTimer) clearTimeout(this.emergencyNoticeTimer)
    this.emergencyNoticeTimer = null
    this.emergencyStopMessage = null
  }

  /** Drop every virtual cursor. Safe after this client is no longer the presenter. */
  private clearVirtualCursors(): void {
    this.cursorsEnabled = false
    void window.KiwiApi.toggleRemoteCursors?.(false)
  }

  ToggleRemoteCursors(enabled: boolean): boolean {
    if (!this.isPresenter) return false
    const blocked = enabled && this.windowShare
    debugLog.info('share-surface', 'toggle cursors', {
      requested: enabled,
      blocked,
      shareSurface: this.shareSurface,
      windowShare: this.windowShare,
      cursorsEnabled: this.cursorsEnabled,
    })
    console.info('[share-surface] toggle cursors', {
      requested: enabled,
      blocked,
      shareSurface: this.shareSurface,
      windowShare: this.windowShare,
      cursorsEnabled: this.cursorsEnabled,
    })
    if (blocked) return false
    this.cursorsEnabled = enabled
    if (!enabled) window.KiwiApi.toggleRemoteCursors(false)
    else window.KiwiApi.toggleRemoteCursors(true)
    return enabled
  }

  async ToggleCamera(): Promise<void> {
    if (this.cameraActive) {
      await this.disableCamera()
      return
    }
    await this.enableCamera()
  }

  sendChat(text: string): void {
    const trimmed = truncateChatText(text.trim())
    if (!trimmed) return
    const msg: CallChatMessage = {
      id: getUUIDv4(),
      from: this.localPeerId,
      name: this.username,
      text: trimmed,
      at: Date.now(),
    }
    this.appendChat(msg)
    this.broadcast({
      t: 'chat',
      v: PROTOCOL_VERSION,
      ...msg,
    })
    const chat = boardState.board
      ? Object.values(boardState.board.dots).find((dot) => dot.kind === 'chat')
      : null
    if (chat && boardState.engine) {
      void boardState.engine.sendMessage({
        chatId: chat.id,
        messageType: 'text',
        text: trimmed,
      })
    }
    this.syncCallOverlay()
  }

  PingRemoteCursor(cursorId: string): void {
    this.broadcast({
      t: 'cursor-ping',
      v: PROTOCOL_VERSION,
      cursorId: this.localPeerId || cursorId,
    })
  }

  UpdateRemoteCursor(cursorData: RemoteCursorData): void {
    if (this.localRemoteGrant?.mouse) return
    this.broadcast({
      t: 'cursor',
      v: PROTOCOL_VERSION,
      id: this.localPeerId || cursorData.id,
      name: cursorData.name,
      foregroundColor: cursorData.foregroundColor,
      backgroundColor: cursorData.backgroundColor,
      x: cursorData.x,
      y: cursorData.y,
    })
  }

  requestRemoteControl(mouse: boolean, keyboard: boolean): void {
    if (this.isPresenter) return
    this.broadcast({
      t: 'remote-control-request',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      mouse,
      keyboard,
    })
  }

  async grantRemoteControl(peerId: string, grant: RemoteControlGrant): Promise<void> {
    if (!this.isPresenter || peerId === this.localPeerId || !this.invite) return
    const link = this.findLinkByRemote(peerId)
    const auth = link ? this.auths.get(link.pendingId) : undefined
    if (!link || !auth?.boundPeerId || auth.boundPeerId !== peerId) return
    if (
      auth.phase !== 'IdentityBound' &&
      auth.phase !== 'MlsMembershipVerified' &&
      auth.phase !== 'ApplicationAuthorized'
    ) {
      return
    }
    if (this.crypto?.leafOf(peerId) === undefined) return
    const fingerprint = this.seenFingerprints.get(peerId)
    if (!fingerprint) return
    const applied: RemoteControlGrant = this.windowShare
      ? { mouse: false, keyboard: grant.keyboard }
      : grant
    if (!applied.mouse && !applied.keyboard) return
    const grantId = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
    this.clearEmergencyNotice()
    this.remoteControl = grantRemoteControlState(this.remoteControl, peerId, applied, {
      grantId,
      roomId: this.invite.roomId,
      presenterId: this.presenterId,
      controllerFingerprint: fingerprint,
      linkId: link.pendingId,
    })
    const state = getPeerRemoteControl(this.remoteControl, peerId)
    this.sendTo(peerId, {
      t: 'remote-control-grant',
      v: PROTOCOL_VERSION,
      peerId,
      mouse: state.mouse,
      keyboard: state.keyboard,
      generation: state.generation,
      grantId: state.grantId,
      roomId: state.roomId,
      presenterId: state.presenterId,
      controllerFingerprint: state.controllerFingerprint,
      linkId: state.linkId,
    })
    this.broadcast({
      t: 'remote-control-status',
      v: PROTOCOL_VERSION,
      peerId,
      presenterId: this.presenterId,
      mouse: state.mouse,
      keyboard: state.keyboard,
    })
    if (state.mouse) window.KiwiApi.removeRemoteCursor?.(peerId)
    await this.syncSidecarArm()
  }

  async revokeRemoteControl(
    peerId: string,
    reason: RemoteControlRevokeReason = 'host',
  ): Promise<void> {
    if (!this.isPresenter && reason === 'host') return
    const prev = getPeerRemoteControl(this.remoteControl, peerId)
    this.remoteControl = revokeRemoteControlState(this.remoteControl, peerId, reason)
    this.inboundRemoteSeq = { ...this.inboundRemoteSeq }
    delete this.inboundRemoteSeq[peerId]
    this.broadcast({
      t: 'remote-control-revoke',
      v: PROTOCOL_VERSION,
      peerId,
      generation: prev.generation + 1,
      reason,
    })
    await this.syncSidecarArm()
  }

  async revokeAllRemoteControl(reason: RemoteControlRevokeReason): Promise<void> {
    const prev = this.remoteControl
    this.remoteControl = revokeAllRemoteControlState(prev)
    this.inboundRemoteSeq = {}
    this.pressedRemoteKeys.clear()
    this.pressedRemoteButtons.clear()
    for (const [peerId, state] of Object.entries(prev)) {
      this.broadcast({
        t: 'remote-control-revoke',
        v: PROTOCOL_VERSION,
        peerId,
        generation: state.generation + 1,
        reason,
      })
    }
    await this.syncSidecarArm()
  }

  async requestRemoteControlPermission(capability: 'post' | 'listen' = 'post'): Promise<void> {
    await window.KiwiApi.remoteControl?.requestPermission?.(capability)
    this.remoteControlCaps = (await window.KiwiApi.remoteControl?.getCapabilities?.()) ?? null
  }

  denyRemoteControlRequest(peerId: string): void {
    if (!this.isPresenter) return
    this.remoteControl = requestRemoteControlState(this.remoteControl, peerId, false, false)
  }

  sendRemotePointerMove(x: number, y: number, sourceId?: string): void {
    const grant = this.localRemoteGrant
    if (!grant?.mouse) return
    this.outboundMotionSeq += 1
    debugLog.sample('remote-input', 'send pointer move', {
      seq: this.outboundMotionSeq,
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
    })
    void this.sendRemoteInputToPresenter({
      t: 'pointer-move',
      v: 1,
      generation: grant.generation,
      grantId: grant.grantId,
      seq: this.outboundMotionSeq,
      x,
      y,
      sourceId,
    })
  }

  sendRemotePointerButton(
    button: 'left' | 'middle' | 'right' | 'back' | 'forward',
    action: 'down' | 'up',
  ): void {
    const grant = this.localRemoteGrant
    if (!grant?.mouse) return
    if (!takeRemoteKeyEdge(this.pressedRemoteButtons, action, button)) {
      debugLog.info('remote-input', 'skip duplicate pointer down', { button, action })
      return
    }
    this.outboundActionSeq += 1
    debugLog.info('remote-input', 'send pointer button', {
      button,
      action,
      seq: this.outboundActionSeq,
      held: [...this.pressedRemoteButtons],
    })
    void this.sendRemoteInputToPresenter({
      t: 'pointer-button',
      v: 1,
      generation: grant.generation,
      grantId: grant.grantId,
      seq: this.outboundActionSeq,
      button,
      action,
    })
  }

  sendRemoteWheel(deltaX: number, deltaY: number): void {
    const grant = this.localRemoteGrant
    if (!grant?.mouse) return
    this.outboundActionSeq += 1
    void this.sendRemoteInputToPresenter({
      t: 'pointer-wheel',
      v: 1,
      generation: grant.generation,
      grantId: grant.grantId,
      seq: this.outboundActionSeq,
      deltaX,
      deltaY,
    })
  }

  sendRemoteKey(event: {
    action: 'down' | 'up'
    code: string
    location?: number
    repeat?: boolean
    modifiers?: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
  }): void {
    const grant = this.localRemoteGrant
    if (!grant?.keyboard) return
    if (!isPortableKeyCode(event.code)) return
    if (!takeRemoteKeyEdge(this.pressedRemoteKeys, event.action, event.code)) return
    this.outboundActionSeq += 1
    void this.sendRemoteInputToPresenter({
      t: 'key',
      v: 1,
      generation: grant.generation,
      grantId: grant.grantId,
      seq: this.outboundActionSeq,
      action: event.action,
      code: event.code,
      location: event.location,
      repeat: event.repeat,
      modifiers: event.modifiers,
    })
  }

  async Setup(
    v: HTMLVideoElement | null = null,
    opts?: { captureDisplay?: boolean; resumeBoardId?: string | null },
  ): Promise<'ok' | 'cancelled' | 'failed'> {
    debugLog.info('room', 'Setup start', {
      hasVideoEl: Boolean(v),
      role: v ? 'joiner' : 'host',
      captureDisplay: opts?.captureDisplay !== false && !v,
    })
    this.bindCallIpc()
    await this.teardown(true)
    this.userSettings = await window.KiwiApi.getSettings()
    this.username = this.userSettings.username
    this.foregroundColor = this.userSettings.foregroundColor
    this.backgroundColor = this.userSettings.backgroundColor
    this.emergencyHotkeyLabel = formatEmergencyHotkey(
      this.userSettings.emergencyHotkey ?? DEFAULT_EMERGENCY_HOTKEY,
    )
    this.clearEmergencyNotice()
    this.remoteControl = {}
    this.bindRemoteControlIpc()
    this.remoteControlCaps = (await window.KiwiApi.remoteControl?.getCapabilities?.()) ?? null
    this.remoteVideo = v
    this.localPeerId = getUUIDv4()
    await this.loadBonjourAvatars()
    this.microphoneActive = this.userSettings.isMicrophoneEnabledOnConnect
    this.recordRemoteScreen = this.userSettings.recordRemoteScreen === true
    this.sessionEndedReason = null
    this.presenterGone = false
    this.quietClose = false
    this.e2eeError = null
    this.identityChanged = false
    await this.loadDeviceIdentity()
    await boardState.setActor({
      id: this.identity?.fingerprint ?? this.localPeerId,
      name: this.username,
      color: this.backgroundColor,
      foregroundColor: this.foregroundColor,
    })
    if (!v) {
      await boardState.ensureSessionBoard(opts?.resumeBoardId ?? boardState.resumeBoardId)
    }
    if (!v && this.e2eeFailClosed()) {
      await this.initHostCrypto()
      if (!this.e2eeActive) {
        this.e2eeError = 'crypto-init-failed'
        debugLog.error('room', 'e2ee is required but host crypto init failed')
        return 'failed'
      }
    }

    await this.startLocalMedia()

    if (!v) {
      this.coordinatorId = this.localPeerId
      this.presenterId = this.localPeerId
      appState.isCoordinator = true
      if (opts?.captureDisplay !== false) {
        const captured = await this.acquireDisplayStream()
        if (captured === 'cancelled' || captured === 'failed') return captured
        this.displayStream = captured
        this.displayStreamActive = true
        this.broadcastDisplayState()
        this.bindDisplayEnded(captured)
      }
    } else {
      appState.isCoordinator = false
      const link = await this.createLink(false, undefined, undefined, 'invite-joiner')
      this.handshakeKey = link.pendingId
      this.links.set(link.pendingId, link)
      debugLog.info('room', 'joiner handshake link created', {
        pendingId: link.pendingId,
        pc: summarizePc(link.pc),
      })
    }
    this.syncLocalPeer()
    debugLog.info('room', 'Setup ok', {
      localPeerId: this.localPeerId,
      coordinatorId: this.coordinatorId,
      presenterId: this.presenterId,
    })
    return 'ok'
  }

  async CreateHostUrl(data: { username: string }): Promise<string | null> {
    this.gcPendingInvites()
    if (this.occupiedSlots() >= MAX_PEERS) {
      debugLog.warn('room', 'CreateHostUrl blocked: room full', { slots: this.occupiedSlots() })
      return null
    }
    const link = await this.createLink(true)
    await this.addLocalMediaToLink(link)
    debugLog.info('room', 'CreateHostUrl adding local media', summarizePc(link.pc))
    const offer = await link.createLocalOffer()
    debugLog.info('room', 'CreateHostUrl local offer', summarizeSdp(offer))
    await link.waitForIceGatheringComplete()
    debugLog.info('room', 'CreateHostUrl ICE gathered', {
      pc: summarizePc(link.pc),
      local: summarizeSdp(link.localDescription),
    })
    this.links.set(link.pendingId, link)
    this.lastCopiedPendingId = link.pendingId
    this.username = data.username || this.username
    const url = await getConnectionString(ConnectionType.HOST, link.localDescription ?? offer, {
      username: this.username,
      invite: this.invite,
    })
    debugLog.info('room', 'CreateHostUrl copied host string', {
      pendingId: link.pendingId,
      urlChars: url.length,
      e2ee: Boolean(this.invite),
    })
    return url
  }

  async CreateParticipantUrl(
    c: RTCSessionDescriptionOptions,
    data: { username: string },
  ): Promise<string> {
    this.username = data.username || this.username
    const link = this.handshakeLink()
    if (!link) {
      debugLog.error('room', 'CreateParticipantUrl: handshake missing')
      throw new Error('viewer handshake is not ready')
    }
    debugLog.info('room', 'CreateParticipantUrl start', {
      incoming: summarizeSdp(c),
      pc: summarizePc(link.pc),
      hasRemote: Boolean(link.pc.remoteDescription),
      localType: link.pc.localDescription?.type ?? 'none',
    })
    if (!link.pc.remoteDescription) {
      await link.setRemoteDescription(c)
      debugLog.info('room', 'CreateParticipantUrl setRemote', summarizePc(link.pc))
    }
    await this.addLocalMediaToLink(link)
    if (link.pc.localDescription?.type !== 'answer') {
      const answer = await link.createLocalAnswer()
      debugLog.info('room', 'CreateParticipantUrl created answer', summarizeSdp(answer))
    }
    await link.waitForIceGatheringComplete()
    const local = link.localDescription
    if (!local?.sdp) {
      debugLog.error('room', 'CreateParticipantUrl: no local SDP', summarizePc(link.pc))
      throw new Error('participant answer is not ready')
    }
    debugLog.info('room', 'CreateParticipantUrl ICE gathered', {
      pc: summarizePc(link.pc),
      local: summarizeSdp(local),
    })
    const url = await getConnectionString(
      ConnectionType.PARTICIPANT,
      answerDescriptionForRemote(local, c.sdp),
      {
        username: this.username,
        invite: this.invite,
      },
    )
    debugLog.info('room', 'CreateParticipantUrl copied answer string', { urlChars: url.length })
    return url
  }

  bindBonjour(send: BonjourSignalSend): void {
    this.bonjourSend = send
    if (this.bonjourCallIds.size > 0) this.signalingKind = 'bonjour'
  }

  hasBonjourCall(callId: string): boolean {
    return this.bonjourCallIds.has(callId)
  }

  async dropBonjourCall(callId: string): Promise<void> {
    if (!this.bonjourCallIds.has(callId) && !this.linkForBonjourCall(callId)) return
    await this.closeBonjourCall(callId)
  }

  private rememberBonjourCall(callId: string): void {
    this.bonjourCallIds.add(callId)
    this.bonjourCallId = callId
    this.signalingKind = 'bonjour'
  }

  private bindLinkCall(link: PeerLink, callId: string): void {
    this.linkCallId.set(link, callId)
    this.rememberBonjourCall(callId)
  }

  private forgetBonjourCall(callId: string): void {
    this.bonjourCallIds.delete(callId)
    this.pendingBonjourOffer.delete(callId)
    this.pendingBonjourIce.delete(callId)
    this.pendingBonjourIceOut.delete(callId)
    this.bonjourLocalSdpSent.delete(callId)
    for (const [link, id] of this.linkCallId) {
      if (id === callId) this.linkCallId.delete(link)
    }
    if (this.bonjourCallId === callId) {
      this.bonjourCallId = this.bonjourCallIds.values().next().value ?? null
    }
    if (this.bonjourCallIds.size === 0) this.signalingKind = 'kiwi'
  }

  private linkForBonjourCall(callId: string): PeerLink | undefined {
    const direct = this.links.get(callId)
    if (direct) return direct
    for (const link of this.links.values()) {
      if (link.pendingId === callId) return link
    }
    return undefined
  }

  private suppressAnswerIpv6(link: PeerLink, candidate: RTCIceCandidateInit): boolean {
    if (link.pc.remoteDescription?.type !== 'offer') return false
    return isUnusableIpv6IceCandidate(candidate, link.offerHasUsableIpv6)
  }

  private emitBonjour(callId: string, payload: BonjourSignalPayload): void {
    if (!this.bonjourSend) {
      if (payload.type === 'offer' || payload.type === 'answer' || payload.type === 'mls-invite') {
        throw new Error('bonjour signaling is not attached')
      }
      return
    }
    this.signalingKind = 'bonjour'
    this.bonjourSend(callId, cloneBonjourPayload(payload))
    if (payload.type !== 'offer' && payload.type !== 'answer') return
    this.bonjourLocalSdpSent.add(callId)
    const queued = this.pendingBonjourIceOut.get(callId) ?? []
    this.pendingBonjourIceOut.delete(callId)
    for (const candidate of queued) {
      this.bonjourSend(callId, cloneBonjourPayload({ type: 'ice', candidate }))
    }
  }

  async startBonjourCall(opts: { callId: string; peerId: string }): Promise<void> {
    this.gcPendingInvites()
    if (this.occupiedSlots() >= MAX_PEERS) throw new Error('room is full')
    if (!this.invite && this.e2eeFailClosed()) {
      await this.initHostCrypto()
      if (!this.invite) throw new Error('e2ee is required but host crypto init failed')
    }
    this.bonjourLocalSdpSent.delete(opts.callId)
    this.pendingBonjourIceOut.set(opts.callId, [])
    this.rememberBonjourCall(opts.callId)
    const link = await this.createLink(true, opts.peerId, opts.callId)
    this.bindLinkCall(link, opts.callId)
    await this.addLocalMediaToLink(link)
    this.links.set(link.pendingId, link)
    const offer = await link.createLocalOffer()
    if (this.invite) {
      this.emitBonjour(opts.callId, { type: 'mls-invite', invite: this.invite })
    }
    this.emitBonjour(opts.callId, { type: 'offer', sdp: offer, invite: this.invite })
    await this.flushBonjourIce(opts.callId, link)
  }

  async requestBonjourJoin(opts: { callId: string; peerId: string }): Promise<void> {
    const handshake = this.handshakeLink()
    if (!handshake) throw new Error('viewer handshake is not ready')
    this.links.delete(handshake.pendingId)
    handshake.expectedPeerId = opts.peerId
    this.links.set(opts.callId, handshake)
    this.handshakeKey = opts.callId
    this.bindLinkCall(handshake, opts.callId)
    await this.flushPendingBonjourOffer(opts.callId)
  }

  async acceptBonjourCall(opts: {
    callId: string
    peerId: string
    offer: RTCSessionDescriptionInit
    invite?: InviteCrypto | null
  }): Promise<void> {
    this.pendingBonjourOffer.delete(opts.callId)
    this.bonjourLocalSdpSent.delete(opts.callId)
    this.pendingBonjourIceOut.set(opts.callId, [])
    this.rememberBonjourCall(opts.callId)
    if (opts.invite) {
      if (
        shouldPrepareJoinerCrypto({
          hasGroup: Boolean(this.crypto?.isReady()),
          isJoinerHandshake: Boolean(this.handshakeLink()) || Boolean(this.links.get(opts.callId)),
        })
      ) {
        await this.initJoinerCrypto(opts.invite)
      }
    } else if (this.e2eeFailClosed() && !this.invite) {
      throw new Error('e2ee is required but the invite is missing')
    }
    if (this.e2eeFailClosed() && !this.e2eeActive) {
      throw new Error('e2ee is required but crypto init failed')
    }
    const handshake = this.links.get(opts.callId) ?? this.handshakeLink()
    if (!handshake) throw new Error('viewer handshake is not ready')
    this.links.delete(handshake.pendingId)
    handshake.expectedPeerId = opts.peerId
    this.links.set(opts.callId, handshake)
    this.handshakeKey = opts.callId
    this.bindLinkCall(handshake, opts.callId)
    if (!opts.offer?.type || !opts.offer.sdp) {
      throw new Error('bonjour offer is missing SDP')
    }
    await handshake.setRemoteDescription(cloneSessionDescription(opts.offer))
    await this.addLocalMediaToLink(handshake)
    const answer = await handshake.createLocalAnswer()
    this.emitBonjour(opts.callId, {
      type: 'answer',
      sdp: answerDescriptionForRemote(answer, opts.offer.sdp),
    })
    await this.flushBonjourIce(opts.callId, handshake)
  }

  async applyBonjourSignal(callId: string, payload: BonjourSignalPayload): Promise<void> {
    if (payload.type === 'hangup') {
      this.pendingBonjourOffer.delete(callId)
      if (!this.bonjourCallIds.has(callId) && !this.linkForBonjourCall(callId)) return
      await this.closeBonjourCall(callId)
      return
    }
    const link = this.linkForBonjourCall(callId)
    if (payload.type === 'mls-invite' && payload.invite) {
      if (!this.invite) await this.initJoinerCrypto(payload.invite)
      return
    }
    if (payload.type === 'offer' && payload.sdp) {
      if (!link) {
        // The caller sends this before accept has created the peer connection.
        this.pendingBonjourOffer.set(callId, payload)
        return
      }
      if (link.pc.remoteDescription) return
      const offer = cloneBonjourPayload(payload).sdp
      if (!offer?.type || !offer.sdp) return
      await this.acceptBonjourCall({
        callId,
        peerId: link.expectedPeerId ?? link.remotePeerId ?? '',
        offer,
        invite: payload.invite ?? this.invite,
      })
      return
    }
    if (payload.type === 'answer' && payload.sdp) {
      if (!link) throw new Error('no pending bonjour call for answer')
      if (link.pc.remoteDescription?.type === 'answer') return
      const answer = cloneBonjourPayload(payload).sdp
      if (!answer?.type || !answer.sdp) throw new Error('bonjour answer is missing SDP')
      await link.setRemoteDescription(cloneSessionDescription(answer))
      await this.flushBonjourIce(callId, link)
      return
    }
    if (payload.type === 'ice' && payload.candidate) {
      if (!link || !link.pc.remoteDescription) {
        const queued = this.pendingBonjourIce.get(callId) ?? []
        queued.push(payload.candidate)
        this.pendingBonjourIce.set(callId, queued)
        return
      }
      try {
        await link.addIceCandidate(payload.candidate)
      } catch {
        // duplicate or out-of-order trickle ICE
      }
    }
  }

  private async closeBonjourCall(callId: string): Promise<void> {
    const link = this.linkForBonjourCall(callId)
    this.forgetBonjourCall(callId)
    if (link) await this.handleRemoteDeparted(link, false)
    if (this.links.size > 0 || this.bonjourCallIds.size > 0) return
    const ended = this.sessionEndedReason
    await this.teardown(true)
    if (ended) this.sessionEndedReason = ended
  }

  private async flushPendingBonjourOffer(callId: string): Promise<void> {
    const payload = this.pendingBonjourOffer.get(callId)
    if (!payload) return
    this.pendingBonjourOffer.delete(callId)
    await this.applyBonjourSignal(callId, payload)
  }

  private async flushBonjourIce(callId: string, link: PeerLink): Promise<void> {
    const queued = this.pendingBonjourIce.get(callId) ?? []
    this.pendingBonjourIce.delete(callId)
    for (const candidate of queued) {
      try {
        await link.addIceCandidate(candidate)
      } catch {
        // duplicate or out-of-order trickle ICE
      }
    }
  }

  async Connect(
    c: RTCSessionDescriptionOptions,
    opts?: { invite?: InviteCrypto | null },
  ): Promise<void> {
    debugLog.info('room', 'Connect start', summarizeSdp(c))
    try {
      if (opts?.invite) {
        if (
          shouldPrepareJoinerCrypto({
            hasGroup: Boolean(this.crypto?.isReady()),
            isJoinerHandshake: Boolean(this.handshakeLink()),
          })
        ) {
          await this.initJoinerCrypto(opts.invite)
          debugLog.info('room', 'initialized joiner mls')
        } else {
          if (this.invite && opts.invite.roomId !== this.invite.roomId) {
            throw new Error('e2ee invite does not match this room')
          }
          debugLog.info('room', 'keeping existing mls group', {
            groupReady: Boolean(this.crypto?.isReady()),
            epoch: this.crypto?.epoch ?? 0,
          })
        }
        if (this.e2eeFailClosed() && !this.e2eeActive) {
          throw new Error('e2ee is required but crypto init failed')
        }
      } else if (this.handshakeLink() && this.e2eeFailClosed() && !this.invite) {
        throw new Error('e2ee is required but the invite is missing')
      }
      const handshake = this.handshakeLink()
      if (handshake) {
        const offer: RTCSessionDescriptionInit = { type: 'offer', sdp: c.sdp }
        debugLog.info('room', 'Connect joiner applying offer', {
          incomingType: c.type,
          pc: summarizePc(handshake.pc),
        })
        await handshake.setRemoteDescription(offer)
        debugLog.info('room', 'Connect joiner after setRemote', summarizePc(handshake.pc))
        await this.addLocalMediaToLink(handshake)
        debugLog.info('room', 'Connect joiner after addLocalMedia', summarizePc(handshake.pc))
        if (handshake.pc.localDescription?.type !== 'answer') {
          const answer = await handshake.createLocalAnswer()
          debugLog.info('room', 'Connect joiner created answer', {
            pc: summarizePc(handshake.pc),
            answer: summarizeSdp(answer),
          })
        }
        return
      }
      const answer: RTCSessionDescriptionInit = { type: 'answer', sdp: c.sdp }
      const pending = this.findPendingForAnswer(answer)
      if (!pending) {
        debugLog.error('room', 'Connect: no pending invite matches answer', {
          answer: summarizeSdp(answer),
          pendingIds: [...this.links.keys()],
        })
        throw new Error('no pending invite matches this answer')
      }
      debugLog.info('room', 'Connect applying answer to pending invite', {
        pendingId: pending.pendingId,
        incomingType: c.type,
        before: summarizePc(pending.pc),
      })
      await pending.setRemoteDescription(answer)
      debugLog.info('room', 'Connect host applied answer', summarizePc(pending.pc))
    } catch (e) {
      debugLog.error('room', 'Connect failed', e)
      errorHandler(e)
      throw e
    }
  }

  async Disconnect(): Promise<void> {
    await this.leave()
  }

  private hangupBonjourCalls(): void {
    for (const callId of this.bonjourCallIds) {
      this.emitBonjour(callId, { type: 'hangup' })
      void window.KiwiApi.bonjour?.hangup?.(callId).catch(() => undefined)
    }
  }

  async leave(): Promise<void> {
    this.hangupBonjourCalls()
    if (this.isCoordinator) {
      const successor = nextCoordinator({
        remainingPeerIds: this.establishedRemoteIds(),
      })
      if (successor) {
        this.broadcast({
          t: 'coordinator-handoff',
          v: PROTOCOL_VERSION,
          coordinatorId: successor,
        })
      }
    }
    this.broadcast({
      t: 'peer-left',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
    })
    await this.teardown(true)
  }

  async endSession(): Promise<void> {
    this.hangupBonjourCalls()
    this.broadcast({
      t: 'session-ended',
      v: PROTOCOL_VERSION,
      byPeerId: this.localPeerId,
    })
    await this.teardown(true)
  }

  async requestToPresent(): Promise<'ok' | 'blocked' | 'cooldown' | 'cancelled' | 'failed'> {
    if (this.presentCapturePending) return 'blocked'
    const now = Date.now()
    if (now < this.cooldownUntil) {
      debugLog.warn('room', 'requestToPresent blocked by cooldown', {
        remainingMs: this.cooldownUntil - now,
      })
      return 'cooldown'
    }
    if (
      !canStartVote({
        now,
        cooldownUntil: 0,
        activeVote: this.activeVote,
        requesterId: this.localPeerId,
        presenterId: this.presenterId,
      })
    ) {
      debugLog.warn('room', 'requestToPresent blocked', {
        isPresenter: this.isPresenter,
        hasActiveVote: Boolean(this.activeVote),
      })
      return 'blocked'
    }
    this.presentCapturePending = true
    try {
      const captured = await this.acquireDisplayStream()
      if (captured === 'cancelled' || captured === 'failed') return captured
      if (!this.localPeerId) {
        this.stopStream(captured)
        return 'cancelled'
      }
      const voteNow = Date.now()
      if (
        !canStartVote({
          now: voteNow,
          cooldownUntil: this.cooldownUntil,
          activeVote: this.activeVote,
          requesterId: this.localPeerId,
          presenterId: this.presenterId,
        })
      ) {
        this.stopStream(captured)
        debugLog.warn('room', 'requestToPresent blocked after capture', {
          hasActiveVote: Boolean(this.activeVote),
        })
        return 'blocked'
      }
      const previousPending = this.pendingDisplayStream
      this.pendingDisplayStream = captured
      this.stopStream(previousPending === captured ? null : previousPending)
      const vote = startVote({
        voteId: getUUIDv4(),
        kind: 'presenter',
        candidateId: this.localPeerId,
        requesterId: this.localPeerId,
        now: voteNow,
        timeoutMs: VOTE_TIMEOUT_MS,
        peerIds: this.allPeerIds(),
      })
      this.activeVote = vote
      this.localVoteCast = true
      this.broadcast({
        t: 'vote-start',
        v: PROTOCOL_VERSION,
        voteId: vote.voteId,
        kind: vote.kind,
        candidateId: vote.candidateId,
        requesterId: vote.requesterId,
        expiresAt: vote.expiresAt,
      })
      this.armVoteTimer(vote)
      if (voteOutcome(vote, Date.now()) === 'approved') {
        await this.concludeVote(vote, true)
      }
      return 'ok'
    } catch (e) {
      errorHandler(e)
      return 'failed'
    } finally {
      this.presentCapturePending = false
    }
  }

  canRequestKick(targetId: string): boolean {
    return canStartKick({
      now: Date.now(),
      cooldownUntil: this.cooldownUntil,
      activeVote: this.activeVote,
      requesterId: this.localPeerId,
      targetId,
      peerIds: this.allPeerIds(),
    })
  }

  async requestKick(targetId: string): Promise<'ok' | 'blocked' | 'cooldown'> {
    const now = Date.now()
    if (now < this.cooldownUntil) {
      debugLog.warn('room', 'requestKick blocked by cooldown', {
        remainingMs: this.cooldownUntil - now,
        targetId,
      })
      return 'cooldown'
    }
    if (
      !canStartKick({
        now,
        cooldownUntil: 0,
        activeVote: this.activeVote,
        requesterId: this.localPeerId,
        targetId,
        peerIds: this.allPeerIds(),
      })
    ) {
      debugLog.warn('room', 'requestKick blocked', {
        targetId,
        hasActiveVote: Boolean(this.activeVote),
      })
      return 'blocked'
    }
    const started = startVote({
      voteId: getUUIDv4(),
      kind: 'kick',
      candidateId: targetId,
      requesterId: this.localPeerId,
      now,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: this.allPeerIds(),
    })
    const vote = castVote(started, this.localPeerId, true)
    this.activeVote = vote
    this.localVoteCast = true
    this.broadcast({
      t: 'vote-start',
      v: PROTOCOL_VERSION,
      voteId: vote.voteId,
      kind: vote.kind,
      candidateId: vote.candidateId,
      requesterId: vote.requesterId,
      expiresAt: vote.expiresAt,
    })
    this.broadcast({
      t: 'vote-cast',
      v: PROTOCOL_VERSION,
      voteId: vote.voteId,
      peerId: this.localPeerId,
      approve: true,
    })
    this.armVoteTimer(vote)
    await this.checkVoteOutcome(vote)
    return 'ok'
  }

  async requestScreenRecording(): Promise<'ok' | 'blocked' | 'cooldown' | 'unavailable'> {
    if (this.screenRecording) {
      await this.stopScreenRecording()
      return 'ok'
    }
    if (!this.isPresenter && !this.recordRemoteScreen) return 'unavailable'
    if (!this.screenRecordingSource()) {
      this.recordingNotice = 'failed'
      return 'unavailable'
    }
    const now = Date.now()
    if (now < this.cooldownUntil) return 'cooldown'
    if (this.activeVote || !this.localPeerId) return 'blocked'
    const vote = startVote({
      voteId: getUUIDv4(),
      kind: 'record',
      candidateId: this.localPeerId,
      requesterId: this.localPeerId,
      now,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: this.allPeerIds(),
    })
    this.activeVote = vote
    this.localVoteCast = true
    this.broadcast({
      t: 'vote-start',
      v: PROTOCOL_VERSION,
      voteId: vote.voteId,
      kind: vote.kind,
      candidateId: vote.candidateId,
      requesterId: vote.requesterId,
      expiresAt: vote.expiresAt,
    })
    this.armVoteTimer(vote)
    if (voteOutcome(vote, Date.now()) === 'approved') {
      await this.concludeVote(vote, true)
    }
    return 'ok'
  }

  clearVoteRejected(): void {
    this.voteRejectedKind = null
  }

  async castLocalVote(approve: boolean): Promise<void> {
    const vote = this.activeVote
    if (!vote || this.localVoteCast !== null) return
    this.localVoteCast = approve
    const next = castVote(vote, this.localPeerId, approve)
    this.activeVote = next
    this.broadcast({
      t: 'vote-cast',
      v: PROTOCOL_VERSION,
      voteId: vote.voteId,
      peerId: this.localPeerId,
      approve,
    })
    await this.checkVoteOutcome(next)
  }

  async changeScreen(): Promise<'ok' | 'cancelled' | 'failed'> {
    if (!this.isPresenter) return 'failed'
    debugLog.info('room', 'changeScreen start')
    const captured = await this.acquireDisplayStream({ releasePrevious: true })
    if (captured === 'cancelled') {
      this.displayStreamActive = false
      this.broadcastDisplayState()
      await this.pushVideoToAll(null, null)
      debugLog.warn('room', 'changeScreen cancelled')
      return 'cancelled'
    }
    if (captured === 'failed') return 'failed'
    const track = captured.getVideoTracks()[0]
    if (!track) {
      this.stopStream(captured)
      return 'failed'
    }
    this.displayStream = captured
    this.displayStreamActive = true
    this.broadcastDisplayState()
    this.bindDisplayEnded(captured)
    await this.pushVideoToAll(track, captured)
    await this.revokeAllRemoteControl('sharing-stopped')
    debugLog.info('room', 'changeScreen ok')
    return 'ok'
  }

  occupiedSlots(): number {
    return 1 + this.establishedRemoteIds().length + this.pendingInviteCount()
  }

  dismissSessionEnded(): void {
    if (this.remoteVideo) this.remoteVideo.srcObject = null
    this.sessionEndedReason = null
  }

  private async loadDeviceIdentity(): Promise<void> {
    const raw = await window.KiwiApi.getDeviceIdentity()
    this.identity = {
      publicKey: fromBase64Url(
        raw.publicKey.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''),
      ),
      privateKey: fromBase64Url(
        raw.privateKey.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''),
      ),
      fingerprint: raw.fingerprint,
    }
  }

  private helloCrypto(link: PeerLink): HelloCrypto | undefined {
    const auth = this.ensureAuth(link)
    if (!this.e2eeActive || !this.identity || !auth) return undefined
    return {
      ...defaultCryptoCapabilities(this.mediaE2eeActive),
      fingerprint: this.identity.fingerprint,
      challenge: toBase64Url(auth.localChallenge),
      devicePublicKey: toBase64Url(this.identity.publicKey),
      e2eeRequired: this.e2eeRequired,
    }
  }

  private refreshVerification(): void {
    this.verification = this.crypto?.getVerificationInfo() ?? null
  }

  private configureMediaE2ee(): void {
    const wants = this.e2eeFailClosed() || this.userSettings?.mediaE2eeEnabled !== false
    const supported = supportsEncodedTransform()
    if (wants && !supported) this.e2eeError = 'media-transform-missing'
    this.mediaE2eeActive = wants && supported
    this.mediaE2ee = this.mediaE2eeActive && this.crypto ? new MediaE2EE(this.crypto) : null
  }

  private async initHostCrypto(): Promise<void> {
    if (!this.identity) return
    this.invite = randomInviteCrypto(this.identity.publicKey)
    this.macKey = await deriveInviteMacKey(this.invite.bootstrapSecret, this.invite.roomId)
    this.crypto = new RoomCrypto()
    await this.crypto.createRoom(this.invite.roomId, this.localPeerId, this.identity)
    this.e2eeActive = true
    this.e2eeRequired = true
    this.configureMediaE2ee()
    this.refreshVerification()
  }

  private async initJoinerCrypto(invite: InviteCrypto): Promise<void> {
    if (!this.identity) return
    this.invite = invite
    this.macKey = await deriveInviteMacKey(invite.bootstrapSecret, invite.roomId)
    this.crypto = new RoomCrypto()
    await this.crypto.prepareJoiner(invite.roomId, this.localPeerId, this.identity)
    this.e2eeActive = true
    this.e2eeRequired = true
    this.configureMediaE2ee()
    this.handshakeLink()?.setMediaE2ee(this.mediaE2ee)
    this.refreshVerification()
  }

  private mediaKindFor(
    link: PeerLink,
    streamId: string,
    trackKind: string,
  ): 'screen' | 'camera' | 'audio' {
    if (trackKind === 'audio') return 'audio'
    const peerId = link.remotePeerId ?? link.pendingId
    const cam = this.remoteCameraState.get(peerId)
    if (cam?.enabled && cam.streamId && cam.streamId === streamId) return 'camera'
    if (this.remoteCameraStreams.get(peerId)?.id === streamId) return 'camera'
    return 'screen'
  }

  private async activateMediaE2ee(): Promise<void> {
    if (!this.mediaE2ee || !this.crypto?.isReady() || !this.crypto.hasRemoteMembers()) return
    this.mediaE2ee.enableTransforms(true)
    debugLog.info('room', 'media e2ee activate', {
      epoch: this.crypto.epoch,
      links: this.links.size,
    })
    for (const link of this.links.values()) {
      link.setMediaE2ee(this.mediaE2ee)
      await link.applyMediaE2ee((streamId, trackKind) =>
        this.mediaKindFor(link, streamId, trackKind),
      )
    }
    this.localMedia?.setE2eeReady(true)
    this.applyMicrophonePublication()
    this.applyCameraPublication()
  }

  private e2eeFailClosed(): boolean {
    return encryptionRequired(this.e2eeRequired, this.userSettings?.e2eeEnabled)
  }

  private appCryptoReady(): boolean {
    return Boolean(this.crypto?.isReady() && this.crypto.hasRemoteMembers())
  }

  private async wrapControl(
    msg: ControlMessage,
    to: string | null = null,
  ): Promise<ControlMessage | null> {
    const action = outboundCryptoAction({
      encryptable: shouldEncryptControl(msg),
      required: this.e2eeFailClosed(),
      ready: this.appCryptoReady(),
    })
    if (action === 'passthrough') return msg
    if (action === 'queue') {
      this.enqueueOutbound(msg, to)
      debugLog.info('room', 'queued encrypted control until mls ready', { t: msg.t })
      return null
    }
    try {
      const domain = domainForControl(msg)
      const encoded = new TextEncoder().encode(serializeControlMessage(msg))
      const sealed = await this.crypto!.encryptApplication(domain, encoded)
      return {
        t: 'e2ee',
        v: PROTOCOL_VERSION,
        ...sealed,
      }
    } catch (error) {
      debugLog.error('room', 'refusing plaintext control; encrypt failed', { t: msg.t, error })
      this.e2eeError = this.e2eeError ?? 'control-encrypt-failed'
      return null
    }
  }

  private async unwrapControl(
    link: PeerLink,
    msg: ControlMessage,
  ): Promise<{ inner: ControlMessage; sender: string | null } | null> {
    if (msg.t !== 'e2ee') {
      if (
        dropPlaintextInbound({
          encryptable: shouldEncryptControl(msg),
          required: this.e2eeFailClosed(),
        })
      ) {
        debugLog.warn('room', 'dropped plaintext control in e2ee room', { t: msg.t })
        return null
      }
      return { inner: msg, sender: null }
    }
    if (!this.crypto?.isReady()) {
      const queued = this.pendingE2ee.get(link) ?? []
      queued.push(msg)
      this.pendingE2ee.set(link, queued)
      return null
    }
    try {
      const plaintext = await this.crypto.decryptApplication(msg)
      const inner = parseControlMessage(new TextDecoder().decode(plaintext))
      if (!inner) return null
      return { inner, sender: msg.sender }
    } catch (error) {
      debugLog.warn('room', 'dropped unauthenticated control', error)
      return null
    }
  }

  private async flushPendingE2ee(link: PeerLink): Promise<void> {
    const queued = this.pendingE2ee.get(link)
    if (!queued?.length) return
    this.pendingE2ee.delete(link)
    for (const msg of queued) {
      await this.onControl(link, msg)
    }
  }

  private async flushPendingOutbound(): Promise<void> {
    if (!this.pendingOutbound.length || !this.appCryptoReady()) return
    const queued = this.pendingOutbound
    this.pendingOutbound = []
    for (const item of queued) {
      if (!item.to) {
        await this.broadcastEncrypted(item.msg)
        continue
      }
      const link = this.findLinkByRemote(item.to)
      if (!link) continue
      const wrapped = await this.wrapControl(item.msg, item.to)
      if (wrapped) link.sendControl(wrapped)
    }
  }

  private async flushAfterMls(link: PeerLink): Promise<void> {
    await this.flushPendingE2ee(link)
    await this.flushPendingOutbound()
    this.attachBoardSync()
    const boardId = boardState.engine?.currentBoardId()
    if (this.isCoordinator && boardId) {
      void this.sendEncrypted(link, {
        t: 'board-attach',
        v: PROTOCOL_VERSION,
        boardId,
        title: boardState.engine?.tryBoard()?.title ?? 'Kiwi Board',
      })
    }
    void boardSessionSync.onBoardOpen(link)
  }

  private attachBoardSync(): void {
    if (!this.crypto) return
    boardSessionSync.attach({
      crypto: this.crypto,
      links: () => this.links.values(),
    })
  }

  private enqueueOutbound(msg: ControlMessage, to: string | null = null): void {
    if (msg.t === 'cursor') {
      this.pendingOutbound = this.pendingOutbound.filter((item) => item.msg.t !== 'cursor')
    }
    this.pendingOutbound.push({ msg, to })
  }

  private async flushPendingKeyPackages(link: PeerLink): Promise<void> {
    if (!this.crypto?.isReady()) return
    const mine = packagesForLink(this.pendingKeyPackages, link.pendingId)
    for (const item of mine) {
      await this.commitAdd(link, item.peerId, item.bytes, item.fingerprint, item.deviceKey)
    }
  }

  private handshakeLink(): PeerLink | null {
    if (!this.handshakeKey) return null
    return this.links.get(this.handshakeKey) ?? null
  }

  private pendingInviteCount(): number {
    let count = 0
    for (const [key, link] of this.links) {
      if (key === this.handshakeKey) continue
      if (!link.remotePeerId) count += 1
    }
    return count
  }

  private gcPendingInvites(): void {
    const now = Date.now()
    const stale: string[] = []
    for (const [key, link] of this.links) {
      if (link.remotePeerId) continue
      if (key === this.handshakeKey) continue
      if (now - link.createdAt > PENDING_INVITE_TTL_MS) stale.push(key)
    }
    for (const key of stale) {
      const link = this.links.get(key)
      if (!link) continue
      this.stopAdaptive(link)
      link.close()
      this.links.delete(key)
    }
  }

  private routableIpv6Promise: Promise<boolean> | null = null

  private routableIpv6(): Promise<boolean> {
    this.routableIpv6Promise ??= Promise.resolve()
      .then(() => window.KiwiApi.hasRoutableIpv6?.() ?? true)
      .catch(() => true)
    return this.routableIpv6Promise
  }

  private async createLink(
    isOfferer: boolean,
    expectedPeerId?: string,
    pendingId?: string,
    sessionKind: PeerLink['sessionKind'] = 'invite-coordinator',
  ): Promise<PeerLink> {
    const rtcConfig = await getRTCPeerConnectionConfig({
      encodedInsertableStreams: this.e2eeFailClosed() && supportsEncodedTransform(),
    })
    const keepRoutableIpv6 = await this.routableIpv6()
    const link = new PeerLink({
      rtcConfig,
      localPeerId: this.localPeerId,
      pendingId: pendingId ?? getUUIDv4(),
      isOfferer,
      expectedPeerId: expectedPeerId ?? null,
      sessionKind,
      mediaE2ee: this.mediaE2ee,
      requireMediaE2ee: this.e2eeFailClosed(),
      keepRoutableIpv6,
      events: {
        onControl: (msg) => {
          void this.onControl(link, msg)
        },
        onTrack: (event) => {
          this.onTrack(link, event)
        },
        onIceConnectionStateChange: (state) => {
          debugLog.info('room', `ICE ${state}`, {
            pendingId: link.pendingId,
            remotePeerId: link.remotePeerId,
            pc: summarizePc(link.pc),
          })
          this.onIceState(link, state)
        },
        onConnectionStateChange: (state) => {
          debugLog.info('room', `PC ${state}`, {
            pendingId: link.pendingId,
            remotePeerId: link.remotePeerId,
            pc: summarizePc(link.pc),
          })
          if (state === 'connected') {
            this.markLive(link)
            this.logSelectedCandidatePair(link)
          }
          if (state === 'failed' || state === 'closed') {
            void this.handleRemoteDeparted(link, false)
          }
        },
        onControlOpen: () => {
          debugLog.info('room', 'control open', {
            pendingId: link.pendingId,
            remotePeerId: link.remotePeerId,
          })
          this.sendHello(link)
          this.sendDisplayState(link)
          this.onMlsOpen(link)
        },
        onMlsOpen: () => {
          debugLog.info('room', 'mls channel open', { pendingId: link.pendingId })
        },
        onMlsFrame: (frame) => {
          this.enqueueMls(() => this.onMlsFrame(link, frame))
        },
        onBoardOpen: () => {
          void boardSessionSync.onBoardOpen(link)
        },
        onBoardMessage: (raw) => {
          void boardSessionSync.onBoardMessage(link, raw)
        },
        onBoardBlob: (frame) => {
          void boardSessionSync.onBoardBlob(frame)
        },
        onNegotiationOffer: (sdp) => {
          const routePeer = link.remotePeerId ?? link.expectedPeerId
          if (!routePeer) return
          this.sendRouted(
            routePeer,
            {
              t: 'mesh-offer',
              v: PROTOCOL_VERSION,
              from: this.localPeerId,
              to: routePeer,
              sdp: pruneRedundantIceCandidates(sdp),
            },
            link,
          )
        },
        onIceCandidate: (candidate) => {
          const callId = this.linkCallId.get(link)
          if (!callId) return
          if (!candidate?.candidate) return
          if (this.suppressAnswerIpv6(link, candidate)) return
          if (!this.bonjourLocalSdpSent.has(callId)) {
            const queued = this.pendingBonjourIceOut.get(callId) ?? []
            queued.push(candidate)
            this.pendingBonjourIceOut.set(callId, queued)
            return
          }
          this.emitBonjour(callId, { type: 'ice', candidate })
        },
        onRemoteInputMotion: (raw) => {
          void this.onRemoteInputRaw(link, raw, 'motion')
        },
        onRemoteInputAction: (raw) => {
          this.inboundActionQueue.enqueue(() => this.onRemoteInputRaw(link, raw, 'action'))
        },
      },
    })
    return link
  }

  private async addLocalMediaToLink(link: PeerLink): Promise<void> {
    link.setMicrophonePublication(this.microphonePublicationEnabled())
    link.setCameraPublication(this.cameraActive)
    if (this.audioStream) {
      const track = this.audioStream.getAudioTracks()[0] ?? null
      await link.setMicrophoneTrack(track, track ? this.audioStream : null)
    }
    if (this.isPresenter && this.displayStream) {
      for (const track of this.displayStream.getVideoTracks()) {
        await link.setDisplayTrack(track, this.displayStream)
      }
    }
    if (this.cameraActive && this.cameraStream) {
      const track = this.cameraStream.getVideoTracks()[0]
      if (track) await link.setCameraTrack(track, this.cameraStream)
    }
  }

  private sendHello(link: PeerLink): void {
    const image = this.imageForSessionPeer(this.localPeerId)
    link.sendControl({
      t: 'hello',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      username: this.username,
      foregroundColor: this.foregroundColor,
      backgroundColor: this.backgroundColor,
      ...(image ? { image } : {}),
      crypto: this.helloCrypto(link),
    })
  }

  private onMlsOpen(link: PeerLink): void {
    if (!this.e2eeActive || !this.crypto) return
    const encoded = this.crypto.encodeKeyPackage()
    if (!encoded) return
    this.sendMlsFrame(
      link,
      bodyToFrame('key-package', this.localPeerId, encoded, {
        fingerprint: this.identity?.fingerprint,
      }),
    )
  }

  private sendMlsFrame(link: PeerLink, frame: MlsFrame): void {
    const chunks = chunkMlsFrame(frame)
    debugLog.info('room', 'mls send', {
      kind: frame.kind,
      bodyChars: frame.body.length,
      chunks: chunks.length,
    })
    for (const chunk of chunks) {
      const ok = link.sendControl({
        t: 'mls',
        v: PROTOCOL_VERSION,
        kind: chunk.kind,
        from: chunk.from,
        to: chunk.to,
        fingerprint: chunk.fingerprint,
        body: chunk.part,
        id: chunk.id,
        i: chunk.i,
        n: chunk.n,
      })
      if (!ok) {
        debugLog.warn('room', 'mls chunk send failed', { kind: frame.kind, i: chunk.i, n: chunk.n })
      }
    }
  }

  private ingestMlsControl(link: PeerLink, msg: Extract<ControlMessage, { t: 'mls' }>): void {
    const frame = this.mlsAssembler.push({
      id: msg.id,
      i: msg.i,
      n: msg.n,
      kind: msg.kind,
      from: msg.from,
      to: msg.to,
      fingerprint: msg.fingerprint,
      part: msg.body,
    })
    if (!frame) return
    debugLog.info('room', 'mls received', {
      kind: frame.kind,
      from: frame.from,
      bodyChars: frame.body.length,
    })
    this.enqueueMls(() => this.onMlsFrame(link, frame))
  }

  private enqueueMls(task: () => Promise<void>): void {
    this.mlsTail = this.mlsTail.then(task).catch((error) => {
      debugLog.error('room', 'mls task failed', error)
    })
  }

  private async onMlsFrame(link: PeerLink, frame: MlsFrame): Promise<void> {
    if (!this.crypto) return
    const generation = this.roomGeneration
    const auth = this.auths.get(link.pendingId)
    if (!auth || !controlPermitted('mls', auth.phase)) return
    try {
      const bytes = frameBodyBytes(frame)
      if (frame.kind === 'key-package') {
        await this.queueKeyPackage(link, auth, frame.from, bytes, frame.fingerprint)
        return
      }
      if (frame.kind === 'welcome') {
        if (frame.to && frame.to !== this.localPeerId) return
        if (!auth.boundPeerId || frame.from !== auth.boundPeerId || !auth.remoteDeviceKey) return
        const verdict = await this.crypto.handleHandshakeMessage(bytes, {
          kind: 'welcome',
          welcome: {
            coordinatorPeerId: frame.from,
            coordinatorSignatureKey: auth.remoteDeviceKey,
          },
        })
        if (generation !== this.roomGeneration || verdict.status !== 'welcome') {
          debugLog.warn('room', 'rejected mls welcome', { from: frame.from, verdict })
          return
        }
        this.refreshLinkPhases()
        this.refreshVerification()
        await this.activateMediaE2ee()
        await this.flushAfterMls(link)
        return
      }
      if (frame.kind === 'commit') {
        if (
          auth.boundPeerId &&
          frame.from !== auth.boundPeerId &&
          frame.from !== this.coordinatorId
        ) {
          return
        }
        const verdict = await this.crypto.handleHandshakeMessage(bytes, {
          kind: 'commit',
          accept: this.handshakeAccept(),
        })
        if (generation !== this.roomGeneration || verdict.status !== 'commit') {
          debugLog.warn('room', 'ignored mls commit', { from: frame.from, verdict })
          return
        }
        this.refreshLinkPhases()
        this.revalidateGrants()
        this.refreshVerification()
        await this.mediaE2ee?.rotateEpoch(this.crypto.epoch)
        await this.activateMediaE2ee()
        await this.flushAfterMls(link)
      }
    } catch (error) {
      debugLog.error('room', 'mls handshake failed', error)
    }
  }

  private async commitAdd(
    link: PeerLink,
    peerId: string,
    keyPackageBytes: Uint8Array,
    fingerprint?: string,
    deviceKey?: Uint8Array,
  ): Promise<void> {
    if (!this.crypto?.isReady()) {
      debugLog.warn('room', 'mls commitAdd skipped; group not ready', { peerId })
      return
    }
    if (!this.isCoordinator) {
      debugLog.info('room', 'mls commitAdd skipped; not coordinator', { peerId })
      return
    }
    if (this.addingMembers.has(peerId) || this.crypto.leafOf(peerId) !== undefined) {
      debugLog.info('room', 'mls member already present', { peerId })
      return
    }
    this.addingMembers.add(peerId)
    try {
      const keyPackage = this.crypto.decodeKeyPackage(keyPackageBytes)
      if (!keyPackage) {
        debugLog.warn('room', 'mls key-package decode failed', {
          peerId,
          bytes: keyPackageBytes.byteLength,
        })
        return
      }
      const auth = this.auths.get(link.pendingId)
      const boundKey = deviceKey ?? auth?.remoteDeviceKey
      if (!boundKey) return
      const bundle = await this.crypto.addMember(keyPackage, peerId, fingerprint ?? '', boundKey)
      if (!bundle) {
        debugLog.warn('room', 'mls addMember failed', { peerId })
        return
      }
      debugLog.info('room', 'mls addMember', {
        peerId,
        epoch: this.crypto.epoch,
        hasWelcome: Boolean(bundle.welcome),
      })
      this.pendingKeyPackages = this.pendingKeyPackages.filter(
        (item) => !(item.linkId === link.pendingId && item.peerId === peerId),
      )
      this.refreshVerification()
      this.refreshLinkPhases()
      if (bundle.welcome) {
        this.sendMlsFrame(
          link,
          bodyToFrame('welcome', this.localPeerId, bundle.welcome, {
            to: peerId,
            fingerprint: this.identity?.fingerprint,
          }),
        )
      }
      this.broadcastMls(bodyToFrame('commit', this.localPeerId, bundle.commit), link)
      await this.activateMediaE2ee()
      await this.flushAfterMls(link)
    } finally {
      this.addingMembers.delete(peerId)
    }
  }

  private broadcastMls(frame: MlsFrame, except?: PeerLink): void {
    for (const item of this.links.values()) {
      if (item === except) continue
      this.sendMlsFrame(item, frame)
    }
  }

  private handshakeAccept(): HandshakeAccept {
    return {
      coordinatorId: this.coordinatorId,
      authorizedRemovals: this.authorizedRemovals,
      authorizedAdds: new Set(this.pendingKeyPackages.map((item) => item.peerId)),
    }
  }

  private controlAuthContext(sender: string): ControlAuthContext {
    return {
      sender,
      presenterId: this.presenterId,
      coordinatorId: this.coordinatorId,
      memberIds: this.allPeerIds(),
      activeVote: this.activeVote,
      now: Date.now(),
      cooldownUntil: this.cooldownUntil,
      acceptedPresenterId: this.acceptedPresenterId,
    }
  }

  private isInviteLink(link: PeerLink): boolean {
    if (!this.handshakeKey) return false
    return (
      link.pendingId === this.handshakeKey ||
      link.remotePeerId === this.handshakeKey ||
      this.handshakeLink() === link
    )
  }

  private shouldAcceptRosterRoles(link: PeerLink): boolean {
    if (this.rosterRolesAccepted) return false
    if (this.localPeerId !== '' && this.localPeerId === this.coordinatorId) return false
    return this.isInviteLink(link)
  }

  private clearDeferredControl(): void {
    this.deferredVoteResult = null
    this.deferredPresenterId = null
  }

  private async onControl(link: PeerLink, msg: ControlMessage): Promise<void> {
    const opened = await this.unwrapControl(link, msg)
    if (!opened) return
    const { inner, sender } = opened
    const phase = this.auths.get(link.pendingId)?.phase ?? 'TransportConnected'
    if (!controlPermitted(inner.t, phase)) {
      if (controlShouldWait(inner.t, phase)) {
        this.holdEarlyControl(link.pendingId, inner)
        debugLog.info('room', 'held control until peer is authenticated', { t: inner.t, phase })
        return
      }
      debugLog.warn('room', 'dropped control before authentication', { t: inner.t, phase })
      return
    }
    switch (inner.t) {
      case 'hello':
        await this.onHello(link, inner)
        return
      case 'hello-auth':
        await this.onHelloAuth(link, inner)
        return
      case 'mls':
        this.ingestMlsControl(link, inner)
        return
      case 'roster':
        await this.onRoster(link, inner)
        return
      case 'mesh-offer':
        await this.onMeshOffer(link, inner)
        return
      case 'mesh-answer':
        await this.onMeshAnswer(link, inner)
        return
      default:
        break
    }
    if (!link.remotePeerId) {
      debugLog.warn('room', 'dropped control before peer binding', { t: inner.t })
      return
    }
    const bound = sender ?? link.remotePeerId
    if (sender && sender !== link.remotePeerId) {
      debugLog.warn('room', 'dropped control from a different peer', {
        t: inner.t,
        sender,
        remotePeerId: link.remotePeerId,
      })
      return
    }
    const decision = authorizeControl(inner, this.controlAuthContext(bound))
    if (decision === 'reject') {
      debugLog.warn('room', 'dropped unauthorized control', { t: inner.t, sender: bound })
      return
    }
    if (decision === 'defer') {
      if (inner.t === 'vote-result') this.deferredVoteResult = inner
      else if (inner.t === 'presenter-changed') this.deferredPresenterId = inner.presenterId
      return
    }
    switch (inner.t) {
      case 'vote-start':
        this.onVoteStart(inner)
        break
      case 'vote-cast':
        await this.onVoteCast(inner)
        break
      case 'vote-result':
        await this.onVoteResult(inner)
        break
      case 'presenter-changed':
        this.acceptedPresenterId = inner.presenterId
        await this.onPresenterChanged(inner.presenterId)
        break
      case 'peer-left':
        await this.onPeerLeftMessage(inner.peerId)
        break
      case 'coordinator-handoff':
        this.onCoordinatorHandoff(inner.coordinatorId)
        break
      case 'session-ended':
        this.onSessionEnded()
        break
      case 'cursor':
        this.onCursor(inner)
        break
      case 'cursor-ping':
        this.onCursorPing(inner.cursorId)
        break
      case 'chat':
        this.onChat(inner)
        break
      case 'camera-state':
        this.onCameraState(inner)
        break
      case 'display-state':
        this.onDisplayState(inner)
        break
      case 'board-attach':
        void boardState.attachRemoteBoard(inner.boardId, inner.title).then(() => {
          this.attachBoardSync()
          void boardSessionSync.syncOpenLinks()
        })
        break
      case 'remote-control-request':
        this.onRemoteControlRequest(inner)
        break
      case 'remote-control-grant':
        this.onRemoteControlGrant(inner)
        break
      case 'remote-control-status':
        this.onRemoteControlStatus(inner)
        break
      case 'remote-control-revoke':
        this.onRemoteControlRevoke(inner)
        break
    }
  }

  private ensureAuth(link: PeerLink): PeerAuth | null {
    const existing = this.auths.get(link.pendingId)
    if (existing && existing.phase !== 'Closed') return existing
    if (!this.identity || !this.invite) return null
    const kind = link.sessionKind === 'mesh' ? 'mesh' : link.sessionKind
    const auth = openPeerAuth({
      localPeerId: this.localPeerId,
      localDeviceKey: this.identity.publicKey,
      sessionKind: kind,
      sessionContext: `${kind === 'mesh' ? 'mesh' : 'invite'}:${this.invite.roomId}`,
      expectedPeerId: link.expectedPeerId,
    })
    this.auths.set(link.pendingId, auth)
    return auth
  }

  private coordinatorKeyBytes(): Uint8Array | null {
    if (!this.invite) return null
    try {
      return fromBase64Url(this.invite.coordinatorPublicKey)
    } catch {
      return null
    }
  }

  private async localKeyPackageDigest(): Promise<Uint8Array> {
    const encoded = this.crypto?.encodeKeyPackage()
    if (!encoded) return new Uint8Array()
    return digestBytes(encoded)
  }

  private async sendHelloAuth(link: PeerLink): Promise<void> {
    const auth = this.auths.get(link.pendingId)
    if (!auth || auth.localProofSent || !this.invite || !this.identity) return
    if (!auth.remoteChallenge || !auth.remoteDeviceKey || !auth.remotePeerIdClaim) return
    const digest = await this.localKeyPackageDigest()
    auth.keyPackageDigest = digest
    const transcript = encodeProofTranscript({
      protocolVersion: CRYPTO_PROTOCOL_VERSION,
      roomId: this.invite.roomId,
      senderChallenge: auth.localChallenge,
      recipientChallenge: auth.remoteChallenge,
      senderPeerId: this.localPeerId,
      recipientPeerId: auth.remotePeerIdClaim,
      senderDeviceKey: auth.localDeviceKey,
      recipientDeviceKey: auth.remoteDeviceKey,
      keyPackageDigest: digest,
      sessionContext: auth.sessionContext,
    })
    const proof =
      auth.sessionKind === 'mesh'
        ? signDeviceProof(this.identity.privateKey, transcript)
        : this.macKey
          ? await signInviteProof(this.macKey, transcript)
          : null
    if (!proof) return
    markLocalProofSent(auth)
    link.sendControl({
      t: 'hello-auth',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      proof: toBase64Url(proof),
      keyPackageDigest: digest.length ? toBase64Url(digest) : '',
    })
  }

  private async onHelloAuth(
    link: PeerLink,
    msg: Extract<ControlMessage, { t: 'hello-auth' }>,
  ): Promise<void> {
    const generation = this.roomGeneration
    const auth = this.ensureAuth(link)
    if (!auth || !this.invite || auth.phase === 'Closed') {
      this.rejectLink(link)
      return
    }
    if (!auth.remotePeerIdClaim || !auth.remoteChallenge || !auth.remoteDeviceKey) {
      const queued = this.queuedHelloAuth.get(link.pendingId) ?? []
      if (queued.length < 32) queued.push(msg)
      this.queuedHelloAuth.set(link.pendingId, queued)
      return
    }
    if (msg.peerId !== auth.remotePeerIdClaim) {
      this.rejectLink(link)
      return
    }
    let proof: Uint8Array
    let digest: Uint8Array
    try {
      proof = fromBase64Url(msg.proof)
      digest = msg.keyPackageDigest ? fromBase64Url(msg.keyPackageDigest) : new Uint8Array()
    } catch {
      this.rejectLink(link)
      return
    }
    if (
      this.usedProofs.has(toBase64Url(proof)) &&
      !(auth.acceptedProof && bytesEqual(auth.acceptedProof, proof))
    ) {
      this.rejectLink(link)
      return
    }
    const transcript = encodeProofTranscript({
      protocolVersion: CRYPTO_PROTOCOL_VERSION,
      roomId: this.invite.roomId,
      senderChallenge: auth.remoteChallenge,
      recipientChallenge: auth.localChallenge,
      senderPeerId: auth.remotePeerIdClaim,
      recipientPeerId: this.localPeerId,
      senderDeviceKey: auth.remoteDeviceKey,
      recipientDeviceKey: auth.localDeviceKey,
      keyPackageDigest: digest,
      sessionContext: auth.sessionContext,
    })
    const verified =
      auth.sessionKind === 'mesh'
        ? verifyDeviceProof(auth.remoteDeviceKey, transcript, proof)
        : this.macKey
          ? await verifyInviteProof(this.macKey, transcript, proof)
          : false
    if (generation !== this.roomGeneration) return
    if (!verified) {
      this.rejectLink(link)
      return
    }
    noteRemoteDigest(auth, digest)
    const accepted = acceptRemoteProof(auth, proof)
    if (!accepted.ok) {
      this.rejectLink(link)
      return
    }
    const previousKey = this.deviceKeys.get(accepted.peerId)
    if (previousKey && !bytesEqual(previousKey, accepted.deviceKey)) {
      this.rejectLink(link)
      return
    }
    const taken = new Set<string>()
    for (const other of this.auths.values()) {
      if (other !== auth && other.boundPeerId) taken.add(other.boundPeerId)
    }
    const bound = bindPeer(auth, taken)
    if (!bound.ok) {
      this.rejectLink(link)
      return
    }
    this.usedProofs.add(toBase64Url(proof))
    this.deviceKeys.set(bound.peerId, accepted.deviceKey)
    const fingerprint = fingerprintFromPublicKey(accepted.deviceKey)
    this.seenFingerprints.set(bound.peerId, fingerprint)
    this.crypto?.pinDeviceKey(bound.peerId, accepted.deviceKey)
    this.crypto?.rememberMember(bound.peerId, fingerprint)
    if (this.remoteControl[bound.peerId]?.grantId) {
      void this.revokeRemoteControl(bound.peerId, 'disconnect')
    }
    this.rekeyLink(link, bound.peerId)
    link.flushNegotiation()
    const profile = this.helloProfiles.get(link.pendingId)
    if (profile) {
      this.upsertPeer(
        this.withAvatar({
          id: bound.peerId,
          username: profile.username,
          foregroundColor: profile.foregroundColor,
          backgroundColor: profile.backgroundColor,
          ...(profile.image ? { image: profile.image } : {}),
        }),
      )
    }
    this.applyBonjourAvatars()
    this.refreshLinkPhases()
    appState.isCoordinator = this.isCoordinator
    this.markLive(link)
    if (this.isCoordinator) this.broadcastRoster()
    this.sendCameraStateTo(link)
    this.refreshVerification()
    await this.activateMediaE2ee()
    await this.flushEarlyControl(link)
    await this.flushEarlyKeyPackages(link)
    await this.flushPendingKeyPackages(link)
    this.onMlsOpen(link)
  }

  private rejectLink(link: PeerLink): void {
    const auth = this.auths.get(link.pendingId)
    if (auth) closeAuth(auth)
    this.pendingKeyPackages = dropLinkPackages(this.pendingKeyPackages, link.pendingId)
    this.earlyKeyPackages.delete(link.pendingId)
    this.earlyControl.delete(link.pendingId)
    this.queuedHelloAuth.delete(link.pendingId)
    this.closing.add(link.pendingId)
    if (link.remotePeerId) this.closing.add(link.remotePeerId)
    this.stopAdaptive(link)
    link.close()
    this.deleteLink(link)
    this.isLive = this.establishedRemoteIds().length > 0
    if (!this.isLive) this.setConnectionState('failed')
  }

  private holdEarlyControl(linkId: string, msg: ControlMessage): void {
    const current = this.earlyControl.get(linkId) ?? []
    this.earlyControl.set(linkId, [...current, msg].slice(-64))
  }

  private async flushEarlyControl(link: PeerLink): Promise<void> {
    const held = this.earlyControl.get(link.pendingId)
    if (!held?.length) return
    this.earlyControl.delete(link.pendingId)
    debugLog.info('room', 'flushing held control', { count: held.length })
    for (const msg of held) await this.onControl(link, msg)
  }

  private holdEarlyKeyPackage(
    linkId: string,
    item: { from: string; bytes: Uint8Array; fingerprint?: string },
  ): void {
    const current = this.earlyKeyPackages.get(linkId) ?? []
    const rest = current.filter((held) => held.from !== item.from)
    this.earlyKeyPackages.set(linkId, [...rest, item].slice(-HANDSHAKE_QUEUE_CAP))
  }

  private async flushEarlyKeyPackages(link: PeerLink): Promise<void> {
    const held = this.earlyKeyPackages.get(link.pendingId)
    if (!held?.length) return
    this.earlyKeyPackages.delete(link.pendingId)
    const auth = this.auths.get(link.pendingId)
    if (!auth) return
    for (const item of held) {
      await this.queueKeyPackage(link, auth, item.from, item.bytes, item.fingerprint)
    }
  }

  private async queueKeyPackage(
    link: PeerLink,
    auth: PeerAuth,
    from: string,
    bytes: Uint8Array,
    fingerprint?: string,
  ): Promise<void> {
    const keyPackage = this.crypto?.decodeKeyPackage(bytes)
    if (!keyPackage) return
    if (keyPackageAwaitingAuth(auth.phase, Boolean(auth.remoteDeviceKey))) {
      this.holdEarlyKeyPackage(link.pendingId, { from, bytes, fingerprint })
      return
    }
    const digest = await digestBytes(bytes)
    const decision = admitKeyPackage({
      phase: auth.phase,
      boundPeerId: auth.boundPeerId,
      frameFrom: from,
      credentialPeerId: credentialPeerId(keyPackage),
      keyPackageDeviceKey: keyPackage.leafNode.signaturePublicKey,
      boundDeviceKey: auth.remoteDeviceKey,
      committedDigest: auth.remoteKeyPackageDigest,
      packageDigest: digest,
      localIsCoordinator: this.isCoordinator,
      alreadyMember: this.crypto?.leafOf(from) !== undefined || this.addingMembers.has(from),
    })
    if (decision.ok === false) {
      debugLog.warn('room', 'rejected key package', { from, reason: decision.reason })
      return
    }
    const item: PendingKeyPackage = {
      linkId: link.pendingId,
      peerId: from,
      bytes,
      fingerprint: fingerprint ?? '',
      deviceKey: auth.remoteDeviceKey,
      at: Date.now(),
    }
    this.pendingKeyPackages = enqueueKeyPackage(this.pendingKeyPackages, item)
    if (this.crypto?.isReady()) {
      await this.commitAdd(link, from, bytes, fingerprint, auth.remoteDeviceKey)
    }
  }

  private refreshLinkPhases(): void {
    if (!this.crypto?.isReady()) return
    for (const link of this.links.values()) {
      const auth = this.auths.get(link.pendingId)
      if (!auth?.boundPeerId) continue
      if (this.crypto.leafOf(auth.boundPeerId) === undefined) continue
      noteMembership(auth)
      if (this.crypto.hasRemoteMembers()) noteApplicationReady(auth)
      void this.flushEarlyControl(link)
    }
  }

  private revalidateGrants(): void {
    if (!this.isPresenter || !this.crypto || !this.invite) return
    for (const [peerId, state] of Object.entries(this.remoteControl)) {
      if (!state.mouse && !state.keyboard) continue
      const fingerprint = this.seenFingerprints.get(peerId) ?? ''
      const member = this.crypto.leafOf(peerId) !== undefined
      if (
        !member ||
        state.presenterId !== this.presenterId ||
        state.roomId !== this.invite.roomId ||
        state.controllerFingerprint !== fingerprint
      ) {
        void this.revokeRemoteControl(peerId, 'host')
      }
    }
  }

  private meshSenderAllowed(link: PeerLink, from: string): boolean {
    const bound = this.auths.get(link.pendingId)?.boundPeerId
    if (!bound) return false
    return bound === from || bound === this.coordinatorId
  }

  private async onHello(
    link: PeerLink,
    msg: Extract<ControlMessage, { t: 'hello' }>,
  ): Promise<void> {
    if (!this.acceptHelloCrypto(msg.crypto) || !msg.crypto) {
      debugLog.warn('room', 'rejected hello: e2ee mismatch', { peerId: msg.peerId })
      this.rejectLink(link)
      return
    }
    const auth = this.ensureAuth(link)
    if (!auth) {
      this.rejectLink(link)
      return
    }
    let deviceKey: Uint8Array
    let challenge: Uint8Array
    try {
      deviceKey = fromBase64Url(msg.crypto.devicePublicKey)
      challenge = fromBase64Url(msg.crypto.challenge)
    } catch {
      this.rejectLink(link)
      return
    }
    if (msg.crypto.fingerprint !== fingerprintFromPublicKey(deviceKey)) {
      this.rejectLink(link)
      return
    }
    const coordinatorKey = this.coordinatorKeyBytes()
    const claim = claimHello(
      auth,
      { peerId: msg.peerId, deviceKey, challenge },
      {
        coordinatorDeviceKey: auth.sessionKind === 'invite-joiner' ? coordinatorKey : null,
        pinnedDeviceKey:
          auth.sessionKind === 'mesh' ? (this.deviceKeys.get(msg.peerId) ?? null) : null,
      },
    )
    if (claim.ok === false) {
      debugLog.warn('room', 'rejected hello', { peerId: msg.peerId, reason: claim.reason })
      this.rejectLink(link)
      return
    }
    const image = avatarImageUrl(msg.image)
    this.helloProfiles.set(link.pendingId, {
      username: msg.username,
      foregroundColor: msg.foregroundColor,
      backgroundColor: msg.backgroundColor,
      ...(image ? { image } : {}),
    })
    if (claim.prove) await this.sendHelloAuth(link)
    const queued = this.queuedHelloAuth.get(link.pendingId) ?? []
    this.queuedHelloAuth.delete(link.pendingId)
    for (const pending of queued) await this.onHelloAuth(link, pending)
  }

  private acceptHelloCrypto(crypto: HelloCrypto | undefined): boolean {
    if (this.e2eeFailClosed()) {
      if (!crypto || crypto.e2eeProtocol !== 'mls-v1') return false
      if (crypto.protocolVersion !== CRYPTO_PROTOCOL_VERSION) return false
      if (!crypto.challenge || !crypto.devicePublicKey) return false
      if (this.mediaE2eeActive && !crypto.mediaE2EE.includes('sframe-rfc9605')) return false
    }
    if (crypto?.e2eeRequired && !this.e2eeActive) return false
    return true
  }

  private async onRoster(
    link: PeerLink,
    msg: Extract<ControlMessage, { t: 'roster' }>,
  ): Promise<void> {
    const bound = this.auths.get(link.pendingId)?.boundPeerId
    if (!bound) return
    if (this.shouldAcceptRosterRoles(link)) {
      if (bound !== msg.coordinatorId) return
      this.coordinatorId = msg.coordinatorId
      this.presenterId = msg.presenterId
      this.rosterRolesAccepted = true
    } else if (bound !== this.coordinatorId) {
      return
    }
    this.peers = uniquePeersById(msg.peers).map((peer) => this.withAvatar(peer))
    appState.isCoordinator = this.isCoordinator
    const handshake = this.handshakeLink()
    const handshakePending = Boolean(handshake && !handshake.remotePeerId)
    for (const peer of this.peers) {
      if (peer.id === this.localPeerId) continue
      if (this.findLinkByRemote(peer.id)) continue
      if (handshakePending) continue
      await this.startMeshTo(peer.id)
    }
    this.attachPresenterVideo()
    this.syncCallOverlay()
  }

  private async startMeshTo(targetId: string): Promise<void> {
    if (this.findLinkByRemote(targetId)) return
    const link = await this.createLink(true, targetId, undefined, 'mesh')
    this.links.set(targetId, link)
    await this.addLocalMediaToLink(link)
    const offer = await link.createLocalOffer()
    await link.waitForIceGatheringComplete()
    this.sendRouted(
      targetId,
      {
        t: 'mesh-offer',
        v: PROTOCOL_VERSION,
        from: this.localPeerId,
        to: targetId,
        sdp: pruneRedundantIceCandidates(link.localDescription ?? offer),
      },
      link,
    )
  }

  private async onMeshOffer(
    fromLink: PeerLink,
    msg: Extract<ControlMessage, { t: 'mesh-offer' }>,
  ): Promise<void> {
    if (!this.meshSenderAllowed(fromLink, msg.from)) return
    const route = routeMeshSignal({
      localPeerId: this.localPeerId,
      coordinatorId: this.coordinatorId,
      to: msg.to,
      from: msg.from,
      connectedPeerIds: this.routablePeerIds(),
    })
    if (route === 'drop') return
    if (route === 'forward') {
      this.sendTo(msg.to, msg)
      return
    }
    const existing = this.findLinkByRemote(msg.from)
    if (existing) {
      const answer = await existing.handleRemoteSdp(msg.sdp)
      if (answer) {
        this.sendRouted(
          msg.from,
          {
            t: 'mesh-answer',
            v: PROTOCOL_VERSION,
            from: this.localPeerId,
            to: msg.from,
            sdp: answerDescriptionForRemote(answer, msg.sdp.sdp),
          },
          fromLink,
        )
      }
      return
    }
    const link = await this.createLink(false, msg.from, undefined, 'mesh')
    this.links.set(msg.from, link)
    await link.setRemoteDescription(msg.sdp)
    await this.addLocalMediaToLink(link)
    const answer = await link.createLocalAnswer()
    await link.waitForIceGatheringComplete()
    link.markEstablished()
    this.sendRouted(
      msg.from,
      {
        t: 'mesh-answer',
        v: PROTOCOL_VERSION,
        from: this.localPeerId,
        to: msg.from,
        sdp: answerDescriptionForRemote(link.localDescription ?? answer, msg.sdp.sdp),
      },
      fromLink,
    )
  }

  private async onMeshAnswer(
    fromLink: PeerLink,
    msg: Extract<ControlMessage, { t: 'mesh-answer' }>,
  ): Promise<void> {
    if (!this.meshSenderAllowed(fromLink, msg.from)) return
    const route = routeMeshSignal({
      localPeerId: this.localPeerId,
      coordinatorId: this.coordinatorId,
      to: msg.to,
      from: msg.from,
      connectedPeerIds: this.routablePeerIds(),
    })
    if (route === 'drop') return
    if (route === 'forward') {
      this.sendTo(msg.to, msg)
      return
    }
    const link = this.findLinkByRemote(msg.from)
    if (!link) return
    await link.setRemoteDescription(msg.sdp)
    link.markEstablished()
    this.markLive(link)
    void fromLink
  }

  private onVoteStart(msg: Extract<ControlMessage, { t: 'vote-start' }>): void {
    if (this.activeVote && this.activeVote.voteId === msg.voteId) return
    this.clearDeferredControl()
    const kind: VoteKind =
      msg.kind === 'kick' ? 'kick' : msg.kind === 'record' ? 'record' : 'presenter'
    const requesterId = msg.requesterId ?? msg.candidateId
    const vote = resumeVote({
      voteId: msg.voteId,
      kind,
      candidateId: msg.candidateId,
      requesterId,
      expiresAt: msg.expiresAt,
      peerIds: this.allPeerIds(),
    })
    this.activeVote = vote
    this.localVoteCast =
      msg.candidateId === this.localPeerId || requesterId === this.localPeerId ? true : null
    this.armVoteTimer(vote)
  }

  private async onVoteCast(msg: Extract<ControlMessage, { t: 'vote-cast' }>): Promise<void> {
    if (!this.activeVote || this.activeVote.voteId !== msg.voteId) return
    const next = castVote(this.activeVote, msg.peerId, msg.approve)
    this.activeVote = next
    await this.checkVoteOutcome(next)
  }

  private async onVoteResult(msg: Extract<ControlMessage, { t: 'vote-result' }>): Promise<void> {
    this.clearVoteTimer()
    this.cooldownUntil = msg.approved ? 0 : Date.now() + VOTE_COOLDOWN_MS
    this.activeVote = null
    this.localVoteCast = null
    if (msg.kind === 'kick') {
      if (msg.approved && msg.removedPeerId) await this.applyKick(msg.removedPeerId, false)
      return
    }
    if (msg.kind === 'record') return
    if (msg.approved) {
      this.acceptedPresenterId = msg.presenterId
      await this.onPresenterChanged(msg.presenterId)
    } else this.stopStream(this.pendingDisplayStream)
    this.pendingDisplayStream = null
  }

  private async checkVoteOutcome(vote: VoteState): Promise<void> {
    const outcome = voteOutcome(vote, Date.now())
    if (outcome === 'pending') return
    if (vote.requesterId === this.localPeerId) {
      this.clearDeferredControl()
      await this.concludeVote(vote, outcome === 'approved')
      return
    }
    await this.flushDeferredVote(vote, outcome === 'approved')
  }

  private async flushDeferredVote(vote: VoteState, approved: boolean): Promise<void> {
    const pending = this.deferredVoteResult
    const presenterId = this.deferredPresenterId
    if (pending?.voteId === vote.voteId) {
      this.deferredVoteResult = null
      const decision = authorizeControl(pending, this.controlAuthContext(vote.requesterId))
      if (decision === 'accept') await this.onVoteResult(pending)
    } else if (pending) {
      this.deferredVoteResult = null
    }
    if (this.presenterId === presenterId) return
    if (presenterId && vote.kind === 'presenter' && vote.candidateId === presenterId && approved) {
      this.deferredPresenterId = null
      this.acceptedPresenterId = presenterId
      await this.onPresenterChanged(presenterId)
      return
    }
    this.deferredPresenterId = null
  }

  private async concludeVote(vote: VoteState, approved: boolean): Promise<void> {
    this.clearVoteTimer()
    this.cooldownUntil = approved ? 0 : Date.now() + VOTE_COOLDOWN_MS
    this.activeVote = null
    this.localVoteCast = null
    if (vote.kind === 'kick') {
      if (!approved) this.voteRejectedKind = 'kick'
      this.broadcast({
        t: 'vote-result',
        v: PROTOCOL_VERSION,
        voteId: vote.voteId,
        approved,
        presenterId: this.presenterId,
        kind: 'kick',
        removedPeerId: approved ? vote.candidateId : '',
      })
      if (approved) await this.applyKick(vote.candidateId, true)
      return
    }
    if (vote.kind === 'record') {
      if (!approved) this.voteRejectedKind = 'record'
      this.broadcast({
        t: 'vote-result',
        v: PROTOCOL_VERSION,
        voteId: vote.voteId,
        approved,
        presenterId: this.presenterId,
        kind: 'record',
        removedPeerId: '',
      })
      if (approved) await this.startScreenRecording()
      return
    }
    if (approved) {
      await this.becomePresenter()
    } else {
      this.voteRejectedKind = 'presenter'
      this.stopStream(this.pendingDisplayStream)
      this.pendingDisplayStream = null
    }
    this.broadcast({
      t: 'vote-result',
      v: PROTOCOL_VERSION,
      voteId: vote.voteId,
      approved,
      presenterId: this.presenterId,
      kind: 'presenter',
      removedPeerId: '',
    })
  }

  private async applyKick(peerId: string, publishCommit: boolean): Promise<void> {
    if (!peerId) return
    this.authorizedRemovals.add(peerId)
    debugLog.info('room', 'applyKick', { peerId, localPeerId: this.localPeerId, publishCommit })
    if (publishCommit && this.crypto?.isReady() && peerId !== this.localPeerId) {
      const commit = await this.crypto.removeMember(peerId)
      if (commit) {
        this.broadcastMls(bodyToFrame('commit', this.localPeerId, commit))
        await this.mediaE2ee?.rotateEpoch(this.crypto.epoch)
        this.refreshVerification()
        await this.activateMediaE2ee()
      }
    }
    if (peerId === this.localPeerId) {
      this.sessionEndedReason = 'removed'
      playSessionEndedSound()
      await this.teardown(true)
      return
    }
    const link = this.findLinkByRemote(peerId)
    if (link) await this.handleRemoteDeparted(link, false)
    else this.removePeerById(peerId)
    window.KiwiApi.removeRemoteCursor?.(peerId)
    void this.revokeRemoteControl(peerId, 'disconnect')
    this.syncCallOverlay()
  }

  private async becomePresenter(): Promise<void> {
    const stream = this.pendingDisplayStream
    if (!stream) return
    const track = stream.getVideoTracks()[0]
    if (!track) {
      this.pendingDisplayStream = null
      this.stopStream(stream)
      return
    }
    this.clearVirtualCursors()
    await this.stopScreenRecording()
    const previous = this.displayStream === stream ? null : this.displayStream
    this.displayStream = stream
    this.pendingDisplayStream = null
    this.stopStream(previous)
    this.displayStreamActive = true
    this.bindDisplayEnded(stream)
    this.presenterId = this.localPeerId
    this.presenterGone = false
    this.broadcastDisplayState()
    this.refreshRemoteScreenActive()
    await this.pushVideoToAll(track, stream)
    this.broadcast({
      t: 'presenter-changed',
      v: PROTOCOL_VERSION,
      presenterId: this.localPeerId,
    })
    this.broadcastRoster()
    await this.revokeAllRemoteControl('presenter-change')
  }

  private async onPresenterChanged(presenterId: string): Promise<void> {
    const wasPresenter = this.isPresenter
    this.presenterId = presenterId
    this.presenterGone = presenterId === ''
    if (wasPresenter && !this.isPresenter) {
      await this.stopPresenting()
    }
    this.remoteDisplayActive = null
    this.attachPresenterVideo()
    this.refreshRemoteScreenActive()
    await this.revokeAllRemoteControl('presenter-change')
  }

  private async stopPresenting(): Promise<void> {
    this.clearVirtualCursors()
    for (const link of this.links.values()) {
      await link.setDisplayTrack(null, null)
    }
    await this.stopScreenRecording()
    this.stopStream(this.displayStream)
    this.displayStream = null
    this.displayStreamActive = false
  }

  private async onPeerLeftMessage(peerId: string): Promise<void> {
    const link = this.findLinkByRemote(peerId)
    if (link) await this.handleRemoteDeparted(link, false)
    else this.removePeerById(peerId)
  }

  private onCoordinatorHandoff(coordinatorId: string): void {
    this.coordinatorId = coordinatorId
    appState.isCoordinator = this.isCoordinator
  }

  private onSessionEnded(): void {
    this.sessionEndedReason = 'host-ended'
    playSessionEndedSound()
    void this.teardown(true)
  }

  private onCursor(msg: Extract<ControlMessage, { t: 'cursor' }>): void {
    if (!this.isPresenter || !this.cursorsEnabled) return
    if (this.remoteControl[msg.id]?.mouse) {
      window.KiwiApi.removeRemoteCursor?.(msg.id)
      return
    }
    window.KiwiApi.updateRemoteCursor({
      id: msg.id,
      name: msg.name,
      foregroundColor: msg.foregroundColor,
      backgroundColor: msg.backgroundColor,
      x: msg.x,
      y: msg.y,
      sourceId: msg.sourceId,
    })
  }

  private onCursorPing(cursorId: string): void {
    if (!this.isPresenter || !this.cursorsEnabled) return
    playCursorPingSound()
    window.KiwiApi.remoteCursorPing(cursorId)
  }

  private onChat(msg: Extract<ControlMessage, { t: 'chat' }>): void {
    this.appendChat({
      id: msg.id,
      from: msg.from,
      name: msg.name,
      text: msg.text,
      at: msg.at,
    })
    this.syncCallOverlay()
  }

  private onDisplayState(msg: Extract<ControlMessage, { t: 'display-state' }>): void {
    if (this.isPresenter || msg.peerId !== this.presenterId) return
    this.remoteDisplayActive = msg.active
  }

  private broadcastDisplayState(): void {
    if (!this.isPresenter) return
    this.broadcast({
      t: 'display-state',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      active: this.displayStreamActive,
    })
  }

  private sendDisplayState(link: PeerLink): void {
    if (!this.isPresenter) return
    void this.sendEncrypted(link, {
      t: 'display-state',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      active: this.displayStreamActive,
    })
  }

  private onCameraState(msg: Extract<ControlMessage, { t: 'camera-state' }>): void {
    this.remoteCameraState.set(msg.peerId, { enabled: msg.enabled, streamId: msg.streamId })
    if (!msg.enabled) this.remoteCameraStreams.delete(msg.peerId)
    this.classifyRemoteVideos(msg.peerId)
    const link = this.findLinkByRemote(msg.peerId)
    if (link) {
      void link.applyMediaE2ee((streamId, trackKind) =>
        this.mediaKindFor(link, streamId, trackKind),
      )
    }
  }

  private onTrack(link: PeerLink, event: RTCTrackEvent): void {
    const peerId = link.remotePeerId ?? link.pendingId
    const stream = event.streams[0] ?? new MediaStream([event.track])
    const receiver = event.receiver
    debugLog.info('room', 'onTrack', {
      kind: event.track.kind,
      peerId,
      streamId: stream.id,
      muted: event.track.muted,
      enabled: event.track.enabled,
      readyState: event.track.readyState,
    })
    if (this.e2eeFailClosed() && !this.mediaE2ee) {
      debugLog.warn('room', 'dropped media track; e2ee required', {
        kind: event.track.kind,
        peerId,
      })
      event.track.enabled = false
      event.track.stop()
      return
    }
    if (receiver) {
      void link.attachReceiver(receiver, {
        sender: peerId,
        kind: this.mediaKindFor(link, stream.id, event.track.kind),
        streamId: stream.id,
      })
    }
    if (event.track.kind === 'video') {
      this.remoteVideoByStreamId.set(stream.id, { peerId, stream })
      this.classifyRemoteVideos(peerId)
    }
    if (event.track.kind === 'audio') {
      this.attachRemoteAudio(peerId, stream)
    }
    event.track.addEventListener('unmute', () => {
      const settings = event.track.getSettings?.()
      debugLog.info('room', 'track unmuted', {
        kind: event.track.kind,
        peerId,
        streamId: stream.id,
        width: settings?.width,
        height: settings?.height,
      })
      if (event.track.kind === 'video') {
        this.attachPresenterVideo()
        this.refreshRemoteScreenActive()
      }
      if (event.track.kind === 'audio') this.attachRemoteAudio(peerId, stream)
    })
    event.track.addEventListener('mute', () => {
      if (event.track.kind === 'video') this.refreshRemoteScreenActive()
    })
    event.track.addEventListener('ended', () => {
      if (event.track.kind !== 'video') return
      const entry = this.remoteVideoByStreamId.get(stream.id)
      const live = stream.getVideoTracks().some((item) => item.readyState === 'live')
      if (entry?.stream === stream && !live) {
        this.remoteVideoByStreamId.delete(stream.id)
        this.classifyRemoteVideos(peerId)
        return
      }
      this.refreshRemoteScreenActive()
    })
  }

  private classifyRemoteVideos(peerId: string): void {
    const cam = this.remoteCameraState.get(peerId)
    const entries = [...this.remoteVideoByStreamId.entries()].filter(
      ([, entry]) => entry.peerId === peerId,
    )
    const picked = pickRemoteCameraAndDisplay({
      streamIds: entries.map(([streamId]) => streamId),
      camera: cam,
      isPresenter: peerId === this.presenterId,
      existingDisplayStreamId: this.remoteVideoStreams.get(peerId)?.id ?? null,
      previousCameraStreamId: this.remoteCameraStreamIds.get(peerId) ?? null,
    })
    const cameraEntry = entries.find(([streamId]) => streamId === picked.cameraStreamId)
    const displayEntry = entries.find(([streamId]) => streamId === picked.displayStreamId)
    if (cameraEntry) {
      this.remoteCameraStreams.set(peerId, cameraEntry[1].stream)
      this.remoteCameraStreamIds.set(peerId, cameraEntry[0])
    } else this.remoteCameraStreams.delete(peerId)
    if (
      cam?.enabled &&
      peerId === this.presenterId &&
      !cameraEntry &&
      displayEntry &&
      entries.length === 1
    ) {
      this.remoteCameraStreamIds.set(peerId, displayEntry[0])
    }
    if (displayEntry) this.remoteVideoStreams.set(peerId, displayEntry[1].stream)
    else this.remoteVideoStreams.delete(peerId)
    this.attachPresenterVideo()
    this.refreshRemoteScreenActive()
    this.syncCallOverlay()
  }

  private presenterDisplayStream(): MediaStream | null {
    return (
      this.remoteVideoStreams.get(this.presenterId) ??
      [...this.remoteVideoStreams.values()].at(-1) ??
      null
    )
  }

  private refreshRemoteScreenActive(): void {
    if (this.isPresenter) {
      this.remoteScreenActive = false
      return
    }
    const track = this.presenterDisplayStream()
      ?.getVideoTracks()
      .find((item) => item.readyState === 'live')
    this.remoteScreenActive = Boolean(track && track.enabled && !track.muted)
  }

  private attachPresenterVideo(): void {
    if (!this.remoteVideo || this.isPresenter) return
    const stream = this.presenterDisplayStream()
    if (!stream) {
      if (this.remoteVideo.srcObject) this.remoteVideo.srcObject = null
      return
    }
    if (this.remoteVideo.srcObject !== stream) {
      this.remoteVideo.srcObject = stream
    }
    if (this.remoteVideo.srcObject) {
      void this.remoteVideo
        .play?.()
        .then(() => {
          debugLog.info('room', 'remote video play', {
            videoWidth: this.remoteVideo?.videoWidth,
            videoHeight: this.remoteVideo?.videoHeight,
          })
        })
        .catch((error) => {
          debugLog.warn('room', 'remote video play failed', error)
        })
    }
  }

  private attachRemoteAudio(peerId: string, stream: MediaStream): void {
    let audio = this.remoteAudioElements.get(peerId)
    if (!audio) {
      audio = document.createElement('audio')
      audio.autoplay = true
      audio.setAttribute('playsinline', '')
      audio.style.display = 'none'
      document.body?.appendChild(audio)
      this.remoteAudioElements.set(peerId, audio)
    }
    if (audio.srcObject !== stream) audio.srcObject = stream
    this.localMedia?.outputs.register(audio)
    void audio.play?.().catch((error) => {
      debugLog.warn('room', 'remote audio play failed', error)
    })
    this.syncRecordingAudio(peerId, stream)
  }

  private onIceState(link: PeerLink, state: RTCIceConnectionState): void {
    const key = link.remotePeerId ?? link.pendingId
    const existing = this.iceGraceTimers.get(key)
    if (existing) {
      clearTimeout(existing)
      this.iceGraceTimers.delete(key)
    }
    if (state === 'connected' || state === 'completed') {
      this.markLive(link)
      this.setConnectionState('connected')
      this.logSelectedCandidatePair(link)
      return
    }
    if (state === 'failed' || state === 'closed') {
      void this.handleRemoteDeparted(link, false)
      return
    }
    if (state === 'disconnected') {
      const timer = setTimeout(() => {
        this.iceGraceTimers.delete(key)
        void this.handleRemoteDeparted(link, false)
      }, ICE_DISCONNECT_GRACE_MS)
      this.iceGraceTimers.set(key, timer)
    }
  }

  private logSelectedCandidatePair(link: PeerLink): void {
    if (this.selectedPairLogged.has(link)) return
    void link.selectedCandidatePair().then((pair) => {
      if (!pair || this.selectedPairLogged.has(link)) return
      this.selectedPairLogged.add(link)
      debugLog.info('room', 'selected candidate pair', {
        pendingId: link.pendingId,
        remotePeerId: link.remotePeerId,
        local: pair.local,
        remote: pair.remote,
      })
    })
  }

  private markLive(link: PeerLink): void {
    link.markEstablished()
    this.startAdaptive(link)
    this.isLive = this.remotePeerCount > 0 || link.iceConnectionState === 'connected'
    if (link.connectionState === 'connected' || link.iceConnectionState === 'connected') {
      this.setConnectionState('connected')
      this.isLive = true
    }
    this.syncLocalPeer()
  }

  private async handleRemoteDeparted(
    link: PeerLink,
    sessionEndedBroadcast: boolean,
  ): Promise<void> {
    const key = link.remotePeerId ?? link.pendingId
    if (this.quietClose || this.closing.has(key)) return
    this.closing.add(key)
    const iceEvidence = link.iceEvidence()
    const peerId = link.remotePeerId
    if (!link.established) {
      debugLog.warn('room', 'ice failure', {
        pendingId: link.pendingId,
        remotePeerId: link.remotePeerId,
        connectionState: link.connectionState,
        iceConnectionState: link.iceConnectionState,
        iceGatheringState: link.pc.iceGatheringState,
        candidates: candidateSummary(iceEvidence.candidates),
        serverErrors: iceEvidence.serverErrors,
        gatheringTimedOut: iceEvidence.gatheringTimedOut,
        established: link.established,
        failure: summarizeIceFailure(iceEvidence),
      })
    }
    this.clearIceGrace(key)
    this.stopAdaptive(link)
    link.close()
    this.deleteLink(link)
    const departedAuth = this.auths.get(link.pendingId)
    if (departedAuth) closeAuth(departedAuth)
    this.auths.delete(link.pendingId)
    this.helloProfiles.delete(link.pendingId)
    this.queuedHelloAuth.delete(link.pendingId)
    this.pendingKeyPackages = dropLinkPackages(this.pendingKeyPackages, link.pendingId)
    this.earlyKeyPackages.delete(link.pendingId)
    this.earlyControl.delete(link.pendingId)
    if (peerId) {
      this.removePeerById(peerId)
      window.KiwiApi.removeRemoteCursor?.(peerId)
      this.remoteControl = dropPeerRemoteControl(this.remoteControl, peerId)
      this.inboundRemoteSeq = { ...this.inboundRemoteSeq }
      delete this.inboundRemoteSeq[peerId]
      if (this.isPresenter) void this.syncSidecarArm()
      this.remoteVideoStreams.delete(peerId)
      this.remoteCameraStreams.delete(peerId)
      this.remoteCameraStreamIds.delete(peerId)
      this.remoteCameraState.delete(peerId)
      for (const [streamId, entry] of this.remoteVideoByStreamId) {
        if (entry.peerId === peerId) this.remoteVideoByStreamId.delete(streamId)
      }
      const audio = this.remoteAudioElements.get(peerId)
      if (audio) {
        audio.srcObject = null
        this.localMedia?.outputs.unregister(audio)
        this.remoteAudioElements.delete(peerId)
      }
      this.syncRecordingAudio(peerId, null)
      await this.dropVoterFromActiveVote(peerId)
    }
    if (this.quietClose) return
    const remaining = this.establishedRemoteIds().length
    const reason = sessionEndedReasonAfterDeparture({
      sessionEndedBroadcast,
      remainingRemoteCount: remaining,
      wasEstablished: link.established,
    })
    if (reason) {
      this.sessionEndedReason = reason
      this.isLive = false
      this.setConnectionState('closed')
      playSessionEndedSound()
      this.refreshRemoteScreenActive()
      return
    }
    this.isLive = remaining > 0
    if (!peerId && remaining === 0) {
      this.setConnectionState('failed', summarizeIceFailure(iceEvidence))
      this.refreshRemoteScreenActive()
      return
    }
    if (peerId && peerId === this.presenterId) {
      this.presenterId = ''
      this.presenterGone = true
    }
    if (peerId && peerId === this.coordinatorId) {
      const next = nextCoordinator({
        remainingPeerIds: [this.localPeerId, ...this.establishedRemoteIds()],
      })
      if (next) {
        this.coordinatorId = next
        appState.isCoordinator = this.isCoordinator
      }
    }
    if (this.isCoordinator) this.broadcastRoster()
    this.refreshRemoteScreenActive()
    this.syncLocalPeer()
    this.syncCallOverlay()
  }

  private async dropVoterFromActiveVote(peerId: string): Promise<void> {
    const vote = this.activeVote
    if (!vote) return
    if (vote.candidateId === peerId || vote.requesterId === peerId) {
      this.clearVoteTimer()
      this.activeVote = null
      this.localVoteCast = null
      this.clearDeferredControl()
      return
    }
    if (!vote.requiredVoterIds.includes(peerId)) return
    const next: VoteState = {
      ...vote,
      requiredVoterIds: vote.requiredVoterIds.filter((id) => id !== peerId),
      votes: Object.fromEntries(Object.entries(vote.votes).filter(([id]) => id !== peerId)),
    }
    this.activeVote = next
    await this.checkVoteOutcome(next)
  }

  private findPendingForAnswer(answer: RTCSessionDescriptionInit): PeerLink | null {
    for (const link of this.links.values()) {
      if (link.remotePeerId) continue
      if (answersMatchOffer(link.localDescription?.sdp, answer.sdp)) return link
    }
    if (this.lastCopiedPendingId) {
      const last = this.links.get(this.lastCopiedPendingId)
      if (last && !last.remotePeerId) return last
    }
    for (const [key, link] of this.links) {
      if (key === this.handshakeKey) continue
      if (!link.remotePeerId) return link
    }
    return null
  }

  private rekeyLink(link: PeerLink, remotePeerId: string): void {
    const occupant = this.links.get(remotePeerId)
    if (occupant && occupant !== link) return
    link.remotePeerId = remotePeerId
    const oldKey = [...this.links.entries()].find(([, value]) => value === link)?.[0]
    if (oldKey && oldKey !== remotePeerId) this.links.delete(oldKey)
    this.links.set(remotePeerId, link)
    const adaptive = this.adaptiveControllers.get(link)
    if (adaptive) adaptive.id = remotePeerId
    const pendingStream = this.remoteVideoStreams.get(link.pendingId)
    if (pendingStream) {
      this.remoteVideoStreams.delete(link.pendingId)
      this.remoteVideoStreams.set(remotePeerId, pendingStream)
      this.attachPresenterVideo()
    }
    const pendingCamera = this.remoteCameraStreams.get(link.pendingId)
    if (pendingCamera) {
      this.remoteCameraStreams.delete(link.pendingId)
      this.remoteCameraStreams.set(remotePeerId, pendingCamera)
    }
    const pendingCamState = this.remoteCameraState.get(link.pendingId)
    if (pendingCamState) {
      this.remoteCameraState.delete(link.pendingId)
      this.remoteCameraState.set(remotePeerId, pendingCamState)
    }
    for (const entry of this.remoteVideoByStreamId.values()) {
      if (entry.peerId === link.pendingId) entry.peerId = remotePeerId
    }
    const pendingAudio = this.remoteAudioElements.get(link.pendingId)
    if (pendingAudio) {
      this.remoteAudioElements.delete(link.pendingId)
      this.remoteAudioElements.set(remotePeerId, pendingAudio)
      this.screenRecorder?.renamePeer(link.pendingId, remotePeerId)
    }
    if (this.handshakeKey === oldKey) this.handshakeKey = remotePeerId
  }

  private findLinkByRemote(peerId: string): PeerLink | undefined {
    return this.links.get(peerId)
  }

  private deleteLink(link: PeerLink): void {
    this.stopAdaptive(link)
    for (const [key, value] of this.links) {
      if (value === link) this.links.delete(key)
    }
  }

  private startAdaptive(link: PeerLink): void {
    if (this.adaptiveControllers.has(link)) return
    const controller = new AdaptiveController({
      id: link.remotePeerId ?? link.pendingId,
      collectStats: () => link.collectAdaptiveStats(),
      applyDisplayProfile: (profile) => link.applyDisplayProfile(profile),
      applyCameraProfile: (profile) => link.applyCameraProfile(profile),
      applyAudioProfile: (profile) => link.applyAudioProfile(profile),
      getContext: () => this.adaptiveContextFor(link),
      logger: {
        info: (message, detail) => debugLog.info('adaptive', message, detail),
        warn: (message, detail) => debugLog.warn('adaptive', message, detail),
      },
      onAfterTick: () => this.refreshCpuGuard(),
    })
    this.adaptiveControllers.set(link, controller)
    controller.start()
  }

  private stopAdaptive(link: PeerLink): void {
    const controller = this.adaptiveControllers.get(link)
    if (!controller) return
    controller.stop()
    this.adaptiveControllers.delete(link)
    this.refreshCpuGuard()
  }

  private stopAllAdaptive(): void {
    for (const controller of this.adaptiveControllers.values()) controller.stop()
    this.adaptiveControllers.clear()
    this.cpuGuardState = initialCpuGuard()
  }

  private adaptiveContextFor(link: PeerLink) {
    const peerId = link.remotePeerId
    const grant = peerId ? getPeerRemoteControl(this.remoteControl, peerId) : null
    return {
      screenActive: this.isPresenter && this.displayStreamActive,
      cameraIntent: this.cameraActive,
      microphoneActive: this.microphoneActive || this.IsMicrophoneActive(),
      speaking: this.speechActivity.speaking,
      remoteControlActive: Boolean(this.isPresenter && grant && (grant.mouse || grant.keyboard)),
      cpuCeiling: this.cpuGuardState.ceiling,
    }
  }

  private refreshCpuGuard(): void {
    const samples = [...this.adaptiveControllers.values()].map(
      (controller) => controller.getHealth().cpu,
    )
    this.cpuGuardState = stepCpuGuard(this.cpuGuardState, samples, Date.now())
    this.localMedia?.setPerformanceBudget(this.cpuGuardState.ceiling)
  }

  private upsertPeer(peer: RoomPeer): void {
    const others = this.peers.filter((item) => item.id !== peer.id)
    this.peers = uniquePeersById([...others, peer])
  }

  private removePeerById(peerId: string): void {
    this.peers = this.peers.filter((peer) => peer.id !== peerId)
  }

  private syncLocalPeer(): void {
    this.upsertPeer(
      this.withAvatar({
        id: this.localPeerId,
        username: this.username,
        foregroundColor: this.foregroundColor,
        backgroundColor: this.backgroundColor,
      }),
    )
    this.syncCallOverlay()
  }

  private async loadBonjourAvatars(): Promise<void> {
    this.bonjourImages.clear()
    this.localBonjourUserId = null
    const api = window.KiwiApi.bonjour
    if (!api?.me || !api.contacts) return
    try {
      const me = await api.me()
      if (me && typeof me === 'object' && 'userId' in me && typeof me.userId === 'string') {
        this.localBonjourUserId = me.userId
        const image = avatarImageUrl('image' in me ? me.image : undefined)
        if (image) this.bonjourImages.set(me.userId, image)
      }
      const contacts = await api.contacts()
      if (!Array.isArray(contacts)) return
      for (const contact of contacts) {
        const image = avatarImageUrl(contact?.image)
        if (contact?.userId && image) this.bonjourImages.set(contact.userId, image)
      }
    } catch {
      return
    }
    this.applyBonjourAvatars()
  }

  private bonjourUserIdForPeer(peerId: string): string | undefined {
    for (const link of this.links.values()) {
      if (link.remotePeerId === peerId && link.expectedPeerId) return link.expectedPeerId
    }
    return undefined
  }

  private imageForSessionPeer(peerId: string): string | undefined {
    const bonjourUserId =
      peerId === this.localPeerId ? this.localBonjourUserId : this.bonjourUserIdForPeer(peerId)
    if (!bonjourUserId) return undefined
    return this.bonjourImages.get(bonjourUserId)
  }

  private withAvatar(peer: RosterPeer): RosterPeer {
    const image = avatarImageUrl(peer.image) ?? this.imageForSessionPeer(peer.id)
    if (!image) {
      if (!peer.image) return peer
      const rest = { ...peer }
      delete rest.image
      return rest
    }
    if (peer.image === image) return peer
    return { ...peer, image }
  }

  private applyBonjourAvatars(): void {
    let changed = false
    const next = this.peers.map((peer) => {
      const updated = this.withAvatar(peer)
      if (updated !== peer) changed = true
      return updated
    })
    if (changed) this.peers = next
  }

  private allPeerIds(): string[] {
    const ids = new Set<string>([this.localPeerId, ...this.establishedRemoteIds()])
    return [...ids]
  }

  private establishedRemoteIds(): string[] {
    const ids: string[] = []
    for (const [key, link] of this.links) {
      if (key === this.handshakeKey && !link.remotePeerId) continue
      if (link.remotePeerId) ids.push(link.remotePeerId)
    }
    return ids
  }

  private routablePeerIds(): string[] {
    return this.establishedRemoteIds()
  }

  private broadcastRoster(): void {
    const withLocal = this.peers.some((peer) => peer.id === this.localPeerId)
      ? this.peers
      : [
          ...this.peers,
          this.withAvatar({
            id: this.localPeerId,
            username: this.username,
            foregroundColor: this.foregroundColor,
            backgroundColor: this.backgroundColor,
          }),
        ]
    this.peers = uniquePeersById(withLocal)
    this.broadcast({
      t: 'roster',
      v: PROTOCOL_VERSION,
      peers: this.peers,
      coordinatorId: this.coordinatorId,
      presenterId: this.presenterId,
    })
    this.syncCallOverlay()
  }

  private broadcast(msg: ControlMessage): void {
    void this.broadcastEncrypted(msg)
  }

  private async broadcastEncrypted(msg: ControlMessage): Promise<void> {
    const wrapped = await this.wrapControl(msg)
    if (!wrapped) return
    for (const link of this.links.values()) {
      link.sendControl(wrapped)
    }
  }

  private sendTo(peerId: string, msg: ControlMessage): boolean {
    const link = this.findLinkByRemote(peerId)
    if (!link) return false
    void this.sendEncrypted(link, msg)
    return true
  }

  private async sendEncrypted(link: PeerLink, msg: ControlMessage): Promise<void> {
    const wrapped = await this.wrapControl(msg, link.remotePeerId)
    if (!wrapped) return
    link.sendControl(wrapped)
  }

  private onRemoteControlRequest(
    msg: Extract<ControlMessage, { t: 'remote-control-request' }>,
  ): void {
    if (!this.isPresenter) return
    if (msg.peerId === this.localPeerId) return
    this.remoteControl = requestRemoteControlState(
      this.remoteControl,
      msg.peerId,
      msg.mouse,
      msg.keyboard,
    )
  }

  private onRemoteControlGrant(msg: Extract<ControlMessage, { t: 'remote-control-grant' }>): void {
    if (msg.peerId !== this.localPeerId) return
    if (msg.presenterId !== this.presenterId || msg.roomId !== this.invite?.roomId) return
    this.remoteControl = {
      ...this.remoteControl,
      [msg.peerId]: {
        requestedMouse: false,
        requestedKeyboard: false,
        mouse: msg.mouse,
        keyboard: msg.keyboard,
        generation: msg.generation,
        grantId: msg.grantId,
        roomId: msg.roomId,
        presenterId: msg.presenterId,
        controllerFingerprint: msg.controllerFingerprint,
        linkId: msg.linkId,
      },
    }
    this.clearEmergencyNotice()
  }

  private onRemoteControlStatus(
    msg: Extract<ControlMessage, { t: 'remote-control-status' }>,
  ): void {
    const current = this.remoteControl[msg.peerId]
    if (current?.grantId) return
    this.remoteControl = {
      ...this.remoteControl,
      [msg.peerId]: {
        requestedMouse: false,
        requestedKeyboard: false,
        mouse: msg.mouse,
        keyboard: msg.keyboard,
        generation: 0,
        grantId: '',
        roomId: this.invite?.roomId ?? '',
        presenterId: msg.presenterId,
        controllerFingerprint: '',
        linkId: '',
      },
    }
  }

  private onRemoteControlRevoke(
    msg: Extract<ControlMessage, { t: 'remote-control-revoke' }>,
  ): void {
    this.remoteControl = {
      ...this.remoteControl,
      [msg.peerId]: {
        requestedMouse: false,
        requestedKeyboard: false,
        mouse: false,
        keyboard: false,
        generation: msg.generation,
        grantId: '',
        roomId: this.remoteControl[msg.peerId]?.roomId ?? '',
        presenterId: this.remoteControl[msg.peerId]?.presenterId ?? '',
        controllerFingerprint: '',
        linkId: '',
      },
    }
    if (msg.reason === 'emergency') this.showEmergencyNotice()
  }

  private async syncSidecarArm(): Promise<void> {
    if (!window.KiwiApi.remoteControl) return
    const active = this.isPresenter ? activeController(this.remoteControl) : null
    if (!active || !this.invite?.roomId || !active.state.grantId) {
      await window.KiwiApi.remoteControl.disarm().catch(() => undefined)
      await window.KiwiApi.remoteControl.releaseAll().catch(() => undefined)
      return
    }
    try {
      await window.KiwiApi.remoteControl.arm({
        mouse: active.state.mouse,
        keyboard: active.state.keyboard,
        generation: active.state.generation,
        sessionId: this.invite.roomId,
        peerId: active.peerId,
      })
    } catch (error) {
      debugLog.warn('room', 'remote control arm failed', error)
      this.remoteControlCaps = (await window.KiwiApi.remoteControl.getCapabilities()) ?? null
    }
  }

  private bindRemoteControlIpc(): void {
    if (this.remoteControlUnsub.length) return
    const emergency = window.KiwiApi.remoteControl?.onEmergencyDisabled?.((event) => {
      if (!this.isPresenter) return
      debugLog.info('room', 'remote control emergency', { reason: event.reason })
      this.showEmergencyNotice()
      void this.revokeAllRemoteControl('emergency')
    })
    const status = window.KiwiApi.remoteControl?.onStatusChanged?.((event) => {
      void event
      void window.KiwiApi.remoteControl?.getCapabilities?.().then((caps) => {
        this.remoteControlCaps = caps ?? null
      })
    })
    if (emergency) this.remoteControlUnsub.push(emergency)
    if (status) this.remoteControlUnsub.push(status)
  }

  private sendRemoteInputToPresenter(msg: RemoteInputMessage): void {
    if (msg.t === 'pointer-move') {
      void this.sendRemoteInputNow(msg)
      return
    }
    if (msg.t === 'pointer-button') {
      this.outboundButtonQueue.enqueue(() => this.sendRemoteInputNow(msg))
      return
    }
    this.outboundActionQueue.enqueue(() => this.sendRemoteInputNow(msg))
  }

  private async sendRemoteInputNow(msg: RemoteInputMessage): Promise<void> {
    const link = this.findLinkByRemote(this.presenterId)
    if (!link) return
    const wrapped = await this.wrapRemoteInput(msg)
    if (!wrapped) return
    if (msg.t === 'pointer-move') link.sendRemoteInputMotion(wrapped)
    else link.sendRemoteInputAction(wrapped)
  }

  private async wrapRemoteInput(msg: RemoteInputMessage): Promise<string | null> {
    if (!this.appCryptoReady()) return null
    try {
      const encoded = new TextEncoder().encode(serializeRemoteInputMessage(msg))
      const sealed = await this.crypto!.encryptApplication('remote-input', encoded)
      return serializeControlMessage({
        t: 'e2ee',
        v: PROTOCOL_VERSION,
        ...sealed,
      })
    } catch (error) {
      debugLog.error('room', 'refusing plaintext remote-input; encrypt failed', error)
      return null
    }
  }

  private async unwrapRemoteInput(
    raw: string,
  ): Promise<{ msg: RemoteInputMessage; sender: string | null; domain: string } | null> {
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
    const asControl = parseControlMessage(JSON.stringify(value))
    if (asControl?.t !== 'e2ee' || asControl.domain !== 'remote-input') return null
    if (!this.crypto?.isReady()) return null
    try {
      const plaintext = await this.crypto.decryptApplication(asControl)
      const msg = parseRemoteInputMessage(new TextDecoder().decode(plaintext))
      if (!msg) return null
      return { msg, sender: asControl.sender, domain: asControl.domain }
    } catch (error) {
      debugLog.warn('room', 'dropped unauthenticated remote-input', error)
      return null
    }
  }

  private remoteInputAllowed(
    link: PeerLink,
    peerId: string,
    msg: Extract<
      RemoteInputMessage,
      { t: 'pointer-move' | 'pointer-button' | 'pointer-wheel' | 'key' }
    >,
    domain: string,
  ): boolean {
    if (!this.isPresenter || !this.invite || !this.crypto?.isReady()) return false
    const auth = this.auths.get(link.pendingId)
    if (!auth?.boundPeerId || auth.boundPeerId !== peerId) return false
    if (auth.phase !== 'ApplicationAuthorized' && auth.phase !== 'MlsMembershipVerified')
      return false
    if (
      this.windowShare &&
      (msg.t === 'pointer-move' || msg.t === 'pointer-button' || msg.t === 'pointer-wheel')
    ) {
      return false
    }
    const kind = msg.t === 'key' ? 'keyboard' : 'mouse'
    return authorizeRemoteInput({
      map: this.remoteControl,
      peerId,
      kind,
      generation: msg.generation,
      grantId: msg.grantId,
      roomId: this.invite.roomId,
      presenterId: this.presenterId,
      fingerprint: this.seenFingerprints.get(peerId) ?? '',
      linkId: link.pendingId,
      isPresenter: true,
      member: this.crypto.leafOf(peerId) !== undefined,
      encrypted: true,
      domain,
    })
  }

  private async onRemoteInputRaw(
    link: PeerLink,
    raw: string,
    channel: 'motion' | 'action',
  ): Promise<void> {
    if (!this.isPresenter) return
    const generation = this.roomGeneration
    const peerId = link.remotePeerId
    if (!peerId) return
    const opened = await this.unwrapRemoteInput(raw)
    if (!opened || generation !== this.roomGeneration) return
    const { msg, sender, domain } = opened
    if (!sender || sender !== peerId) {
      debugLog.warn('remote-input', 'dropped; sender is not the transport peer', { sender, peerId })
      return
    }
    if (
      msg.t !== 'pointer-move' &&
      msg.t !== 'pointer-button' &&
      msg.t !== 'pointer-wheel' &&
      msg.t !== 'key'
    ) {
      return
    }
    if (!this.remoteInputAllowed(link, peerId, msg, domain)) return
    const kind = msg.t === 'key' ? 'keyboard' : 'mouse'
    if (!inputMatchesGrant(this.remoteControl, peerId, kind, msg.generation, msg.grantId)) return
    const seq = acceptSeq(this.inboundRemoteSeq, peerId, channel, msg.seq)
    if (!seq.ok) return
    this.inboundRemoteSeq = seq.next
    if (!this.remoteInputAllowed(link, peerId, msg, domain) || generation !== this.roomGeneration) {
      return
    }
    const api = window.KiwiApi.remoteControl
    if (!api) return
    if (msg.t === 'pointer-move') {
      debugLog.sample('remote-input', 'host pointer move', {
        seq: msg.seq,
        x: Math.round(msg.x * 1000) / 1000,
        y: Math.round(msg.y * 1000) / 1000,
      })
      await api.pointerMove(msg)
      return
    }
    if (msg.t === 'pointer-button') {
      debugLog.info('remote-input', 'host pointer button', {
        button: msg.button,
        action: msg.action,
        seq: msg.seq,
      })
      await api.pointerButton(msg)
      return
    }
    if (msg.t === 'pointer-wheel') {
      await api.wheel(msg)
      return
    }
    await api.key(msg)
  }

  private sendRouted(to: string, msg: ControlMessage, fallback: PeerLink): void {
    if (this.sendTo(to, msg)) return
    void this.sendEncrypted(fallback, msg)
    if (this.coordinatorId && this.coordinatorId !== this.localPeerId) {
      this.sendTo(this.coordinatorId, msg)
    }
  }

  private async pushVideoToAll(
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): Promise<void> {
    for (const link of this.links.values()) {
      await link.setDisplayTrack(track, stream)
    }
  }

  private armVoteTimer(vote: VoteState): void {
    this.clearVoteTimer()
    const delay = Math.max(0, vote.expiresAt - Date.now())
    this.voteTimer = setTimeout(() => {
      if (!this.activeVote || this.activeVote.voteId !== vote.voteId) return
      void this.checkVoteOutcome(this.activeVote)
    }, delay)
  }

  private clearVoteTimer(): void {
    if (this.voteTimer) {
      clearTimeout(this.voteTimer)
      this.voteTimer = null
    }
  }

  private clearIceGrace(key: string): void {
    const timer = this.iceGraceTimers.get(key)
    if (timer) clearTimeout(timer)
    this.iceGraceTimers.delete(key)
  }

  private async reportShareSurface(
    stream: MediaStream,
    frame: { width: number; height: number },
  ): Promise<void> {
    const track = stream.getVideoTracks()[0]
    const settings = track?.getSettings?.() as
      | { displaySurface?: string; width?: number; height?: number }
      | undefined
    const detail = {
      displaySurface: settings?.displaySurface ?? null,
      settingsWidth: settings?.width ?? 0,
      settingsHeight: settings?.height ?? 0,
      frameWidth: frame.width,
      frameHeight: frame.height,
      settingsKeys: settings ? Object.keys(settings) : [],
      screen: { width: window.screen?.width ?? null, height: window.screen?.height ?? null },
    }
    debugLog.info('share-surface', 'capture frame', detail)
    console.info('[share-surface] capture frame', detail)
    const report = window.KiwiApi.setShareDisplaySurface
    if (typeof report !== 'function') return
    const resolved = await report(settings?.displaySurface, frame.width, frame.height)
    if (resolved !== 'monitor' && resolved !== 'window' && resolved !== 'browser') {
      debugLog.warn('share-surface', 'unresolved surface', { resolved })
      console.info('[share-surface] unresolved surface', { resolved })
      return
    }
    this.shareSurface = resolved
    const applied = {
      resolved,
      windowShare: this.windowShare,
      cursorsEnabled: this.cursorsEnabled,
    }
    debugLog.info('share-surface', 'applied', applied)
    console.info('[share-surface] renderer applied', applied)
    if (this.windowShare) await this.limitPointerToFullscreen()
  }

  private async limitPointerToFullscreen(): Promise<void> {
    debugLog.info('share-surface', 'limit pointer to fullscreen', {
      shareSurface: this.shareSurface,
      cursorsEnabled: this.cursorsEnabled,
    })
    console.info('[share-surface] limit pointer to fullscreen', {
      shareSurface: this.shareSurface,
      cursorsEnabled: this.cursorsEnabled,
    })
    this.ToggleRemoteCursors(false)
    const entries = Object.entries(this.remoteControl)
    for (const [peerId, state] of entries) {
      if (!this.windowShare) return
      if (!state.mouse) continue
      if (state.keyboard) await this.grantRemoteControl(peerId, { mouse: false, keyboard: true })
      else await this.revokeRemoteControl(peerId, 'host')
    }
  }

  private bindDisplayEnded(stream: MediaStream): void {
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (this.displayStream !== stream) return
        this.displayStreamActive = false
        this.broadcastDisplayState()
        void this.revokeAllRemoteControl('sharing-stopped')
        this.releaseDisplayAwake()
      })
    }
  }

  private async setOverlayTemporarilyHidden(hidden: boolean): Promise<void> {
    if (!this.overlayOpen) return
    await window.KiwiApi.setCallOverlayVisible?.(!hidden)
  }

  private async acquireDisplayStream(options?: {
    releasePrevious?: boolean
  }): Promise<MediaStream | 'cancelled' | 'failed'> {
    await this.setOverlayTemporarilyHidden(true)
    try {
      if (options?.releasePrevious) {
        await this.stopScreenRecording()
        this.stopStream(this.displayStream)
        this.displayStream = null
      }
      debugLog.info('room', 'getDisplayMedia start', {
        releasePrevious: Boolean(options?.releasePrevious),
      })
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      })
      if (!stream.getVideoTracks().length) {
        this.stopStream(stream)
        debugLog.warn('room', 'getDisplayMedia returned no video tracks')
        return 'failed'
      }
      const frame = await this.waitForCapturedDisplay(stream)
      if (frame === 'cancelled') {
        this.stopStream(stream)
        debugLog.warn('room', 'getDisplayMedia capture not live', { live: frame })
        console.info('[share-surface] capture ended before a frame')
        return frame
      }
      await this.reportShareSurface(stream, frame)
      return stream
    } catch (e) {
      if (e && typeof e === 'object' && 'name' in e && e.name === 'NotAllowedError') {
        return 'cancelled'
      }
      errorHandler(e)
      return 'failed'
    } finally {
      await this.setOverlayTemporarilyHidden(false)
    }
  }

  private capturePreview(): HTMLVideoElement | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
    try {
      const video = document.createElement('video')
      const canWatch =
        typeof video.requestVideoFrameCallback === 'function' ||
        typeof video.addEventListener === 'function'
      return canWatch ? video : null
    } catch {
      return null
    }
  }

  private capturedFrame(track: MediaStreamTrack): { width: number; height: number } | 'cancelled' {
    if (!displayCaptureReady(track)) return 'cancelled'
    const settings = track.getSettings?.()
    return { width: settings?.width ?? 0, height: settings?.height ?? 0 }
  }

  private waitForCapturedDisplay(
    stream: MediaStream,
  ): Promise<{ width: number; height: number } | 'cancelled'> {
    const track = stream.getVideoTracks()[0]
    if (!track || track.readyState === 'ended') return Promise.resolve('cancelled')
    const video = this.capturePreview()
    if (!video) return Promise.resolve(this.capturedFrame(track))

    const waiting = {
      readyState: track.readyState,
      muted: track.muted,
    }
    debugLog.info('share-surface', 'waiting for capture frame', waiting)
    console.info('[share-surface] waiting for capture frame', waiting)

    return new Promise((resolve) => {
      let settled = false
      const finish = (result: { width: number; height: number } | 'cancelled'): void => {
        if (settled) return
        settled = true
        track.removeEventListener('ended', onEnded)
        video.srcObject = null
        video.remove()
        resolve(result)
      }
      const onEnded = (): void => finish('cancelled')
      track.addEventListener('ended', onEnded)
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      const onFrame = (): void => {
        if (track.readyState === 'ended') {
          finish('cancelled')
          return
        }
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          finish({ width: video.videoWidth, height: video.videoHeight })
          return
        }
        if (typeof video.requestVideoFrameCallback === 'function') {
          video.requestVideoFrameCallback(() => onFrame())
        }
      }
      if (typeof video.requestVideoFrameCallback === 'function') {
        video.requestVideoFrameCallback(() => onFrame())
      } else {
        video.addEventListener('resize', () => onFrame())
        video.addEventListener('loadeddata', () => onFrame(), { once: true })
      }
      void video.play?.().catch(() => undefined)
    })
  }

  private displayCaptureLive(): boolean {
    const live = (stream: MediaStream | null): boolean =>
      Boolean(stream?.getVideoTracks().some((track) => track.readyState === 'live'))
    return live(this.displayStream) || live(this.pendingDisplayStream)
  }

  private releaseDisplayAwake(): void {
    if (this.displayCaptureLive()) return
    void window.KiwiApi?.setShareDisplaySurface?.('', 0, 0)
  }

  private stopStream(stream: MediaStream | null): void {
    if (!stream) return
    for (const track of stream.getTracks()) track.stop()
    this.releaseDisplayAwake()
  }

  private async teardown(quiet: boolean): Promise<void> {
    this.roomGeneration += 1
    boardSessionSync.detach()
    await boardState.saveNow()
    await this.stopScreenRecording()
    this.quietClose = quiet
    this.clearVoteTimer()
    for (const timer of this.iceGraceTimers.values()) clearTimeout(timer)
    this.iceGraceTimers.clear()
    this.stopAllAdaptive()
    for (const link of this.links.values()) link.close()
    this.links.clear()
    this.speechActivity.stop()
    this.stopStream(this.displayStream)
    this.stopStream(this.pendingDisplayStream)
    await this.localMedia?.dispose()
    this.localMedia = null
    this.displayStream = null
    this.pendingDisplayStream = null
    this.audioStream = null
    this.cameraStream = null
    this.cameraSendStreamId = ''
    this.cameraActive = false
    this.mediaState = emptyLocalMediaState()
    this.chatMessages = []
    this.remoteVideoStreams.clear()
    this.remoteVideoByStreamId.clear()
    this.remoteCameraStreams.clear()
    this.remoteCameraStreamIds.clear()
    this.remoteCameraState.clear()
    this.cameraPreviews = []
    this.overlayOpen = false
    this.resetOverlaySync()
    this.loopback.close()
    window.KiwiApi.toggleCallOverlay?.(false)
    for (const audio of this.remoteAudioElements.values()) {
      audio.srcObject = null
      this.localMedia?.outputs.unregister(audio)
      audio.remove()
    }
    this.remoteAudioElements.clear()
    this.hasAudioInput = false
    this.isLive = false
    this.activeVote = null
    this.localVoteCast = null
    this.voteRejectedKind = null
    this.displayStreamActive = false
    this.remoteScreenActive = false
    this.remoteDisplayActive = null
    this.presentCapturePending = false
    this.clearVirtualCursors()
    this.remoteControl = {}
    this.inboundRemoteSeq = {}
    this.pressedRemoteKeys.clear()
    this.pressedRemoteButtons.clear()
    this.outboundActionQueue.reset()
    this.outboundButtonQueue.reset()
    this.inboundActionQueue.reset()
    this.clearEmergencyNotice()
    void window.KiwiApi.remoteControl?.disarm?.()
    this.peers = []
    this.handshakeKey = null
    this.lastCopiedPendingId = null
    this.localPeerId = ''
    this.coordinatorId = ''
    this.presenterId = ''
    this.rosterRolesAccepted = false
    this.acceptedPresenterId = null
    this.authorizedRemovals.clear()
    this.clearDeferredControl()
    this.closing.clear()
    this.e2eeActive = false
    this.mediaE2eeActive = false
    this.e2eeRequired = false
    this.verification = null
    this.invite = null
    this.macKey = null
    this.auths.clear()
    this.helloProfiles.clear()
    this.queuedHelloAuth.clear()
    this.usedProofs.clear()
    this.deviceKeys.clear()
    this.bonjourCallId = null
    this.bonjourCallIds.clear()
    this.linkCallId.clear()
    this.signalingKind = 'kiwi'
    this.pendingBonjourOffer.clear()
    this.pendingBonjourIce.clear()
    this.pendingBonjourIceOut.clear()
    this.bonjourLocalSdpSent.clear()
    this.seenFingerprints.clear()
    this.pendingKeyPackages = []
    this.earlyKeyPackages.clear()
    this.earlyControl.clear()
    this.pendingE2ee.clear()
    this.pendingOutbound = []
    this.addingMembers.clear()
    this.mlsAssembler = new MlsAssembler()
    this.mlsTail = Promise.resolve()
    this.mediaE2ee?.detach()
    this.mediaE2ee = null
    await this.crypto?.dispose()
    this.crypto = null
    window.KiwiApi.toggleRemoteCursors(false)
    appState.isCoordinator = false
    this.setConnectionState('disconnected')
  }

  private bindCallIpc(): void {
    if (this.callIpcBound) return
    this.callIpcBound = true
    window.KiwiApi.onCallOverlayClosed?.(() => {
      this.overlayOpen = false
      this.resetOverlaySync()
      this.loopback.close()
    })
    window.KiwiApi.onCallOverlayReady?.(() => {
      void this.onCallOverlayReady()
    })
    window.KiwiApi.onCallChatSend?.((text) => {
      this.sendChat(text)
    })
    window.KiwiApi.onCallToggleCamera?.(() => {
      void this.ToggleCamera()
    })
    window.KiwiApi.onCallLoopAnswer?.((sdp) => {
      void this.loopback.handleAnswer(sdp)
    })
    window.KiwiApi.onCallLoopIce?.((candidate) => {
      void this.loopback.addIce(candidate)
    })
    window.KiwiApi.onCallMediaCommand?.((request) => {
      void this.handleCallMediaCommand(request)
    })
  }

  private async onCallOverlayReady(): Promise<void> {
    this.overlayOpen = true
    this.resetOverlaySync()
    await this.loopback.start()
    this.syncCallOverlay()
  }

  private async enableCamera(): Promise<void> {
    try {
      await this.localMedia?.setCameraEnabled(true)
      this.cameraActive = Boolean(this.localMedia?.camera.isEnabled())
      this.cameraStream = this.localMedia?.logicalCameraStream() ?? null
      this.cameraSendStreamId = this.cameraStream?.id ?? ''
      this.applyCameraPublication()
      this.broadcastCameraState()
      this.syncCallOverlay()
    } catch (e) {
      errorHandler(e)
    }
  }

  private async disableCamera(): Promise<void> {
    if (!this.cameraActive && !this.cameraStream) return
    await this.localMedia?.setCameraEnabled(false)
    this.cameraActive = false
    this.applyCameraPublication()
    this.broadcastCameraState()
    this.syncCallOverlay()
  }

  private broadcastCameraState(): void {
    const msg = {
      t: 'camera-state' as const,
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      enabled: this.cameraActive,
      streamId: this.cameraActive ? this.cameraSendStreamId : '',
    }
    this.broadcast(msg)
  }

  private sendCameraStateTo(link: PeerLink): void {
    if (!this.cameraActive) return
    void this.sendEncrypted(link, {
      t: 'camera-state',
      v: PROTOCOL_VERSION,
      peerId: this.localPeerId,
      enabled: true,
      streamId: this.cameraSendStreamId,
    })
  }

  private appendChat(msg: CallChatMessage): void {
    if (this.chatMessages.some((item) => item.id === msg.id)) return
    const next = [...this.chatMessages, msg]
    this.chatMessages = next.length > CHAT_MAX_MESSAGES ? next.slice(-CHAT_MAX_MESSAGES) : next
  }

  private hasLiveVideoTrack(stream: MediaStream | null | undefined): boolean {
    return Boolean(stream?.getVideoTracks().some((track) => track.readyState !== 'ended'))
  }

  private cameraSources(): Array<{ peerId: string; stream: MediaStream }> {
    const sources: Array<{ peerId: string; stream: MediaStream }> = []
    if (this.cameraActive && this.hasLiveVideoTrack(this.cameraStream) && this.cameraStream) {
      sources.push({ peerId: this.localPeerId, stream: this.cameraStream })
    }
    for (const [peerId, stream] of this.remoteCameraStreams) {
      if (!this.remoteCameraState.get(peerId)?.enabled) continue
      if (!this.hasLiveVideoTrack(stream)) continue
      sources.push({ peerId, stream })
    }
    return sources
  }

  private callPeerInfos(): CallPeerInfo[] {
    return uniquePeersById(this.peers).map((peer) => ({
      id: peer.id,
      name: peer.username,
      foregroundColor: peer.foregroundColor,
      backgroundColor: peer.backgroundColor,
      cameraEnabled:
        peer.id === this.localPeerId
          ? this.cameraActive
          : Boolean(this.remoteCameraState.get(peer.id)?.enabled),
      isLocal: peer.id === this.localPeerId,
    }))
  }

  private resetOverlaySync(): void {
    this.lastOverlayPeers = ''
    this.lastOverlayChat = ''
    this.lastOverlayMedia = ''
    this.lastOverlaySources = ''
  }

  private cameraPreviewSignature(sources: Array<{ peerId: string; stream: MediaStream }>): string {
    return sources
      .map((source) => {
        const track =
          source.stream.getVideoTracks().find((item) => item.readyState !== 'ended') ??
          source.stream.getVideoTracks()[0]
        return `${source.peerId}:${source.stream.id}:${track?.id ?? ''}`
      })
      .join('|')
  }

  private syncCallOverlay(): void {
    const sources = this.cameraSources()
    const sourceSignature = this.cameraPreviewSignature(sources)
    if (sourceSignature !== this.lastOverlaySources) {
      this.cameraPreviews = sources
    }
    if (!this.overlayOpen) {
      this.lastOverlaySources = sourceSignature
      return
    }
    const peers = cloneForIpc(this.callPeerInfos())
    const chat = cloneForIpc(this.chatMessages)
    const media = cloneForIpc(this.mediaState)
    const peersSignature = JSON.stringify(peers)
    const chatSignature = JSON.stringify(chat)
    const mediaSignature = JSON.stringify(media)
    if (peersSignature !== this.lastOverlayPeers) {
      this.lastOverlayPeers = peersSignature
      window.KiwiApi.sendCallPeers?.(peers)
    }
    if (chatSignature !== this.lastOverlayChat) {
      this.lastOverlayChat = chatSignature
      window.KiwiApi.sendCallChat?.(chat)
    }
    if (mediaSignature !== this.lastOverlayMedia) {
      this.lastOverlayMedia = mediaSignature
      window.KiwiApi.sendCallMediaState?.(media)
    }
    if (sourceSignature !== this.lastOverlaySources) {
      this.lastOverlaySources = sourceSignature
      void this.loopback.setVideoSources(sources)
    }
  }

  async refreshMediaDevices(): Promise<void> {
    await this.localMedia?.refreshDevices()
  }

  async unlockMediaLabels(): Promise<void> {
    await this.localMedia?.unlockLabels()
  }

  async setCameraDevice(deviceId: string): Promise<void> {
    await this.localMedia?.setCameraDevice(deviceId)
  }

  async setMicrophoneDevice(deviceId: string): Promise<void> {
    await this.localMedia?.setMicrophoneDevice(deviceId)
  }

  async setAudioOutputDevice(deviceId: string): Promise<void> {
    await this.localMedia?.setAudioOutputDevice(deviceId)
  }

  async setCameraEffect(effect: CameraEffect): Promise<void> {
    await this.localMedia?.setCameraEffect(effect)
  }

  async setCameraEffectQuality(quality: CameraEffectQuality): Promise<void> {
    await this.localMedia?.setCameraEffectQuality(quality)
  }

  private async startLocalMedia(): Promise<void> {
    const settings = mediaSettingsFromUnknown(this.userSettings)
    this.localMedia = new LocalMediaController({
      publishMicrophone: (track, stream) => this.publishMicrophoneToLinks(track, stream),
      publishCamera: (track, stream) => this.publishCameraToLinks(track, stream),
      persistMediaSettings: async (patch) => {
        await window.KiwiApi.patchMediaSettings(cloneForIpc(patch))
      },
      loadBackground: async (backgroundId) => {
        const loaded = await window.KiwiApi.loadCameraBackground?.(backgroundId)
        if (!loaded?.bytes) return null
        return new Blob([loaded.bytes], { type: loaded.mimeType })
      },
    })
    this.localMedia.onStateChange = (state) => {
      this.mediaState = state
      this.hasAudioInput = state.hasAudioInput
      this.microphoneActive = state.microphoneEnabled
      this.cameraActive = state.cameraEnabled
      this.cameraStream = this.localMedia?.logicalCameraStream() ?? this.cameraStream
      this.audioStream = this.localMedia?.logicalMicrophoneStream() ?? this.audioStream
      this.syncCallOverlay()
    }
    this.localMedia.onMicrophoneRebound = () => {
      this.speechActivity.start(this.audioStream)
    }
    await this.localMedia.initialize(
      settings,
      this.userSettings?.isMicrophoneEnabledOnConnect !== false,
    )
    this.audioStream = this.localMedia.logicalMicrophoneStream()
    this.cameraStream = this.localMedia.logicalCameraStream()
    this.cameraSendStreamId = this.cameraStream.id
    this.hasAudioInput = this.localMedia.snapshot().hasAudioInput
    this.microphoneActive =
      this.hasAudioInput && this.userSettings?.isMicrophoneEnabledOnConnect !== false
    debugLog.info('room', `audio input ${this.hasAudioInput ? 'available' : 'unavailable'}`)
    this.speechActivity.start(this.audioStream)
    this.applyMicrophonePublication()
    try {
      const backgrounds = (await window.KiwiApi.listCameraBackgrounds?.()) ?? []
      this.localMedia.setBackgrounds(backgrounds)
    } catch {
      this.localMedia.setBackgrounds([])
    }
  }

  private microphonePublicationEnabled(): boolean {
    if (this.e2eeFailClosed() && !this.mediaE2ee) return false
    return this.microphoneActive && this.HasAudioInput()
  }

  private applyMicrophonePublication(): void {
    const enabled = this.microphonePublicationEnabled()
    this.localMedia?.setE2eeReady(!(this.e2eeFailClosed() && !this.mediaE2ee))
    for (const link of this.links.values()) link.setMicrophonePublication(enabled)
  }

  private applyCameraPublication(): void {
    for (const link of this.links.values()) link.setCameraPublication(this.cameraActive)
  }

  private async publishMicrophoneToLinks(
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): Promise<void> {
    const previous = this.audioStream?.getAudioTracks()[0] ?? null
    const updated: PeerLink[] = []
    try {
      for (const link of this.links.values()) {
        await link.setMicrophoneTrack(track, stream)
        updated.push(link)
      }
    } catch (error) {
      for (const link of updated) {
        try {
          await link.setMicrophoneTrack(previous, previous ? this.audioStream : null)
        } catch {
          link.setMicrophonePublication(false)
        }
      }
      throw error
    }
    this.applyMicrophonePublication()
  }

  private async publishCameraToLinks(
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): Promise<void> {
    const previous = this.cameraActive ? (this.cameraStream?.getVideoTracks()[0] ?? null) : null
    const updated: PeerLink[] = []
    try {
      for (const link of this.links.values()) {
        await link.setCameraTrack(track, stream)
        updated.push(link)
        void this.adaptiveControllers.get(link)?.tick()
      }
    } catch (error) {
      for (const link of updated) {
        try {
          await link.setCameraTrack(previous, previous ? this.cameraStream : null)
        } catch {
          link.setCameraPublication(false)
        }
      }
      throw error
    }
    this.applyCameraPublication()
  }

  private async handleCallMediaCommand(request: CallMediaCommandRequest): Promise<void> {
    const reply = (ok: boolean, error?: string): void => {
      window.KiwiApi.sendCallMediaResult?.({
        requestId: request.requestId,
        ok,
        error,
        state: cloneForIpc(this.mediaState),
      })
    }
    if (!this.localMedia || request.sessionGeneration !== this.mediaState.sessionGeneration) {
      reply(false, 'stale session')
      return
    }
    try {
      const command = request.command
      if (command.type === 'refresh-devices') await this.refreshMediaDevices()
      else if (command.type === 'unlock-labels') await this.unlockMediaLabels()
      else if (command.type === 'set-camera') await this.setCameraDevice(command.deviceId)
      else if (command.type === 'set-microphone') await this.setMicrophoneDevice(command.deviceId)
      else if (command.type === 'set-audio-output')
        await this.setAudioOutputDevice(command.deviceId)
      else if (command.type === 'set-camera-enabled') {
        if (command.enabled) await this.enableCamera()
        else await this.disableCamera()
      } else if (command.type === 'set-microphone-enabled') {
        await this.setMicrophoneEnabled(command.enabled)
      } else if (command.type === 'set-camera-effect') await this.setCameraEffect(command.effect)
      else if (command.type === 'set-camera-quality') {
        await this.setCameraEffectQuality(command.quality)
      } else if (command.type === 'import-background') {
        const imported = await window.KiwiApi.importCameraBackground?.()
        if (imported) {
          const backgrounds = (await window.KiwiApi.listCameraBackgrounds?.()) ?? []
          this.localMedia.setBackgrounds(backgrounds)
          await this.setCameraEffect({ mode: 'image', backgroundId: imported.id })
        }
      } else if (command.type === 'delete-background') {
        if (
          this.mediaState.cameraEffect.mode === 'image' &&
          this.mediaState.cameraEffect.backgroundId === command.backgroundId &&
          !command.replacement
        ) {
          reply(false, 'replacement required')
          return
        }
        await window.KiwiApi.deleteCameraBackground?.(command.backgroundId)
        if (command.replacement) await this.setCameraEffect(command.replacement)
        const backgrounds = (await window.KiwiApi.listCameraBackgrounds?.()) ?? []
        this.localMedia.setBackgrounds(backgrounds)
      }
      reply(true)
    } catch (error) {
      reply(false, error instanceof Error ? error.message : String(error))
    }
  }

  private setConnectionState(state: string, failure: IceFailureReason | null = null): void {
    const nextFailure = connectionFailureForState(state, failure)
    if (this.connectionState === state && this.connectionFailure === nextFailure) return
    this.connectionFailure = nextFailure
    this.connectionState = state
  }
}
