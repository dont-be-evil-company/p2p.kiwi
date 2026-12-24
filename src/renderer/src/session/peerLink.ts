import {
  cloneSessionDescription,
  dropUnusableIpv6IceCandidates,
  isUnusableIpv6IceCandidate,
  sdpHasIceCandidate,
  sdpHasUsableIpv6Candidate,
} from '../Utils'
import type { ControlMessage } from './controlProtocol'
import { parseControlMessage, serializeControlMessage } from './controlProtocol'
import { debugLog } from '../debugLog.svelte'
import { ICE_GATHERING_TIMEOUT_MS } from './constants'
import {
  candidateSummary,
  iceCandidateEvidence,
  sanitizeIceServerUrl,
  selectedPairEvidence,
  type IceCandidateEvidence,
  type IceFailureEvidence,
  type IceServerError,
  type SelectedPairEvidence,
} from './iceFailure'
import { decodeMlsFrame, encodeMlsFrame, type MlsFrame } from '../crypto/mlsWire'
import { asBufferSource } from '../crypto/constants'
import type { MediaE2EE } from '../crypto/mediaE2ee'
import type { MediaStreamIdentity } from '../crypto/roomCrypto'
import type { AudioProfile, CameraProfile, ScreenProfile } from './adaptive/types'
import { scaleResolutionDownBy } from './adaptive/qualityProfiles'

export const REMOTE_INPUT_MOTION_LABEL = 'remote-input-motion'
export const REMOTE_INPUT_ACTIONS_LABEL = 'remote-input-actions'
export const BOARD_CHANNEL_LABEL = 'board'
export const BOARD_BLOB_CHANNEL_LABEL = 'board-blob'
export const MOTION_BACKPRESSURE_BYTES = 8 * 1024

export type PeerLinkEvents = {
  onControl: (msg: ControlMessage) => void
  onTrack: (event: RTCTrackEvent) => void
  onIceConnectionStateChange: (state: RTCIceConnectionState) => void
  onConnectionStateChange: (state: RTCPeerConnectionState) => void
  onControlOpen: () => void
  onNegotiationOffer: (sdp: RTCSessionDescriptionInit) => void
  onMlsOpen?: () => void
  onMlsFrame?: (frame: MlsFrame) => void
  onIceCandidate?: (candidate: RTCIceCandidateInit | null) => void
  onRemoteInputMotion?: (raw: string) => void
  onRemoteInputAction?: (raw: string) => void
  onBoardMessage?: (raw: string) => void
  onBoardBlob?: (frame: ArrayBuffer) => void
  onBoardOpen?: () => void
}

type PeerLinkOptions = {
  rtcConfig: RTCConfiguration
  localPeerId: string
  pendingId: string
  isOfferer: boolean
  remotePeerId?: string | null
  expectedPeerId?: string | null
  sessionKind?: 'invite-coordinator' | 'invite-joiner' | 'mesh'
  events: PeerLinkEvents
  mediaE2ee?: MediaE2EE | null
  requireMediaE2ee?: boolean
  keepRoutableIpv6?: boolean
}

export class PeerLink {
  readonly pendingId: string
  readonly localPeerId: string
  readonly createdAt = Date.now()
  readonly sessionKind: 'invite-coordinator' | 'invite-joiner' | 'mesh'
  remotePeerId: string | null
  expectedPeerId: string | null
  readonly pc: RTCPeerConnection
  established = false
  private control: RTCDataChannel | null = null
  private mls: RTCDataChannel | null = null
  private remoteInputMotion: RTCDataChannel | null = null
  private remoteInputActions: RTCDataChannel | null = null
  private board: RTCDataChannel | null = null
  private boardBlob: RTCDataChannel | null = null
  private readonly events: PeerLinkEvents
  private makingOffer = false
  private ignoreOffer = false
  private suppressNegotiation = true
  private negotiationPending = false
  private closed = false
  private displaySender: RTCRtpSender | null = null
  private cameraSender: RTCRtpSender | null = null
  private microphoneSender: RTCRtpSender | null = null
  private mediaE2ee: MediaE2EE | null
  private requireMediaE2ee: boolean
  private heldEnabled = new WeakMap<MediaStreamTrack, boolean>()
  private microphonePublication = true
  private cameraPublication = true
  private extraSenders = new Map<RTCRtpSender, MediaStreamIdentity>()
  private extraReceivers: Array<{
    receiver: RTCRtpReceiver
    streamId: string
    trackKind: string
    identity: MediaStreamIdentity
  }> = []
  private pendingMotion: string | null = null
  private motionFlushTimer: ReturnType<typeof setTimeout> | null = null
  private readonly candidates: IceCandidateEvidence[] = []
  private readonly serverErrors: IceServerError[] = []
  private gatheringTimedOut = false
  private readonly keepRoutableIpv6: boolean
  private remoteOfferHasUsableIpv6 = false

  constructor(opts: PeerLinkOptions) {
    this.pendingId = opts.pendingId
    this.localPeerId = opts.localPeerId
    this.sessionKind = opts.sessionKind ?? 'invite-coordinator'
    this.remotePeerId = opts.remotePeerId ?? null
    this.expectedPeerId = opts.expectedPeerId ?? null
    this.events = opts.events
    this.mediaE2ee = opts.mediaE2ee ?? null
    this.requireMediaE2ee = Boolean(opts.requireMediaE2ee)
    this.keepRoutableIpv6 = opts.keepRoutableIpv6 ?? true
    this.pc = new RTCPeerConnection(opts.rtcConfig)
    this.pc.ontrack = (event): void => {
      this.events.onTrack(event)
    }
    this.pc.onconnectionstatechange = (): void => {
      this.events.onConnectionStateChange(this.pc.connectionState)
    }
    this.pc.oniceconnectionstatechange = (): void => {
      this.events.onIceConnectionStateChange(this.pc.iceConnectionState)
    }
    this.pc.onicecandidate = (event: RTCPeerConnectionIceEvent): void => {
      const evidence = iceCandidateEvidence(event.candidate)
      if (evidence) {
        this.candidates.push(evidence)
        debugLog.info('ice', 'candidate', {
          pendingId: this.pendingId,
          remotePeerId: this.remotePeerId,
          type: evidence.type,
          protocol: evidence.protocol,
          addressFamily: evidence.addressFamily,
        })
      } else if (!event.candidate) {
        debugLog.info('ice', 'gathering complete', {
          pendingId: this.pendingId,
          remotePeerId: this.remotePeerId,
          candidates: candidateSummary(this.candidates),
        })
      }
      this.events.onIceCandidate?.(event.candidate ? event.candidate.toJSON() : null)
    }
    this.pc.onicecandidateerror = (event: RTCPeerConnectionIceErrorEvent): void => {
      const url = sanitizeIceServerUrl(event.url ?? '')
      const error = {
        url,
        code: event.errorCode,
        text: event.errorText ?? '',
      }
      this.serverErrors.push(error)
      debugLog.warn('ice', 'candidate error', {
        pendingId: this.pendingId,
        remotePeerId: this.remotePeerId,
        url: error.url,
        errorCode: error.code,
        errorText: error.text,
      })
    }
    this.pc.addEventListener('icegatheringstatechange', () => {
      debugLog.info('ice', 'gathering state', {
        pendingId: this.pendingId,
        remotePeerId: this.remotePeerId,
        state: this.pc.iceGatheringState,
        candidates: candidateSummary(this.candidates),
      })
    })
    this.pc.onnegotiationneeded = (): void => {
      void this.onNegotiationNeeded()
    }
    if (opts.isOfferer) {
      this.control = this.pc.createDataChannel('control')
      this.bindControl(this.control)
      this.mls = this.pc.createDataChannel('mls')
      this.bindMls(this.mls)
      this.remoteInputMotion = this.pc.createDataChannel(REMOTE_INPUT_MOTION_LABEL, {
        ordered: false,
        maxRetransmits: 0,
      })
      this.bindRemoteInput(this.remoteInputMotion, 'motion')
      this.remoteInputActions = this.pc.createDataChannel(REMOTE_INPUT_ACTIONS_LABEL, {
        ordered: true,
      })
      this.bindRemoteInput(this.remoteInputActions, 'action')
      this.board = this.pc.createDataChannel(BOARD_CHANNEL_LABEL)
      this.bindBoard(this.board)
      this.boardBlob = this.pc.createDataChannel(BOARD_BLOB_CHANNEL_LABEL)
      this.bindBoardBlob(this.boardBlob)
    } else {
      this.pc.ondatachannel = (event: RTCDataChannelEvent): void => {
        if (event.channel.label === 'control') {
          this.control = event.channel
          this.bindControl(event.channel)
        }
        if (event.channel.label === 'mls') {
          this.mls = event.channel
          this.bindMls(event.channel)
        }
        if (event.channel.label === REMOTE_INPUT_MOTION_LABEL) {
          this.remoteInputMotion = event.channel
          this.bindRemoteInput(event.channel, 'motion')
        }
        if (event.channel.label === REMOTE_INPUT_ACTIONS_LABEL) {
          this.remoteInputActions = event.channel
          this.bindRemoteInput(event.channel, 'action')
        }
        if (event.channel.label === BOARD_CHANNEL_LABEL) {
          this.board = event.channel
          this.bindBoard(event.channel)
        }
        if (event.channel.label === BOARD_BLOB_CHANNEL_LABEL) {
          this.boardBlob = event.channel
          this.bindBoardBlob(event.channel)
        }
      }
    }
  }

  get polite(): boolean {
    const remote = this.remotePeerId ?? this.expectedPeerId
    return remote !== null && this.localPeerId > remote
  }

  get isControlOpen(): boolean {
    return this.control?.readyState === 'open'
  }

  get iceConnectionState(): RTCIceConnectionState {
    return this.pc.iceConnectionState
  }

  get connectionState(): RTCPeerConnectionState {
    return this.pc.connectionState
  }

  iceEvidence(): IceFailureEvidence {
    return {
      candidates: this.candidates.map((candidate) => ({ ...candidate })),
      serverErrors: this.serverErrors.map((error) => ({ ...error })),
      gatheringTimedOut: this.gatheringTimedOut,
    }
  }

  async selectedCandidatePair(): Promise<SelectedPairEvidence | null> {
    try {
      return selectedPairEvidence(await this.pc.getStats())
    } catch {
      return null
    }
  }

  get localDescription(): RTCSessionDescriptionInit | null {
    return this.pc.localDescription
  }

  get offerHasUsableIpv6(): boolean {
    return this.remoteOfferHasUsableIpv6
  }

  markEstablished(): void {
    this.established = true
    this.suppressNegotiation = false
  }

  /** Renegotiate if a track was added before the remote peer id was known. */
  flushNegotiation(): void {
    if (!this.negotiationPending) return
    void this.onNegotiationNeeded()
  }

  sendControl(msg: ControlMessage): boolean {
    if (!this.control || this.control.readyState !== 'open') return false
    try {
      this.control.send(serializeControlMessage(msg))
      return true
    } catch (error) {
      console.warn('control send failed', error)
      return false
    }
  }

  sendBoard(raw: string): boolean {
    if (!this.board || this.board.readyState !== 'open') return false
    try {
      this.board.send(raw)
      return true
    } catch (error) {
      console.warn('board send failed', error)
      return false
    }
  }

  sendBoardBlob(frame: ArrayBuffer): boolean {
    if (!this.boardBlob || this.boardBlob.readyState !== 'open') return false
    try {
      this.boardBlob.send(frame)
      return true
    } catch (error) {
      console.warn('board blob send failed', error)
      return false
    }
  }

  sendMls(frame: MlsFrame): boolean {
    if (!this.mls || this.mls.readyState !== 'open') return false
    this.mls.send(asBufferSource(encodeMlsFrame(frame)).buffer)
    return true
  }

  get motionBufferedAmount(): number {
    return this.remoteInputMotion?.bufferedAmount ?? 0
  }

  sendRemoteInputMotion(raw: string): boolean {
    if (!this.remoteInputMotion || this.remoteInputMotion.readyState !== 'open') return false
    if (this.motionBufferedAmount > MOTION_BACKPRESSURE_BYTES) {
      this.pendingMotion = raw
      this.scheduleMotionFlush()
      return true
    }
    return this.flushMotion(raw)
  }

  sendRemoteInputAction(raw: string): boolean {
    if (!this.remoteInputActions || this.remoteInputActions.readyState !== 'open') return false
    try {
      this.remoteInputActions.send(raw)
      return true
    } catch (error) {
      console.warn('remote-input action send failed', error)
      return false
    }
  }

  setMediaE2ee(media: MediaE2EE | null): void {
    this.mediaE2ee = media
  }

  async applyMediaE2ee(
    resolveKind?: (streamId: string, trackKind: string) => MediaStreamIdentity['kind'],
  ): Promise<void> {
    for (const [sender, identity] of this.extraSenders) {
      await this.pushSender(sender, identity)
    }
    for (const item of this.extraReceivers) {
      const kind = resolveKind?.(item.streamId, item.trackKind) ?? item.identity.kind
      item.identity = {
        ...item.identity,
        sender: this.remotePeerId ?? item.identity.sender,
        kind,
      }
      await this.pushReceiver(item.receiver, item.identity)
    }
  }

  addTrack(track: MediaStreamTrack, stream: MediaStream): RTCRtpSender {
    const existing = this.pc.getSenders().find((sender) => sender.track?.id === track.id)
    if (existing) return existing
    const sender = this.pc.addTrack(track, stream)
    if (track.kind === 'audio') {
      this.microphoneSender = sender
      this.applyPublication(track, this.microphonePublication)
      void this.attachSender(sender, {
        sender: this.localPeerId,
        kind: 'audio',
        streamId: stream.id,
      })
    }
    return sender
  }

  setMicrophonePublication(enabled: boolean): void {
    this.microphonePublication = enabled
    this.applyPublication(this.microphoneSender?.track ?? null, enabled)
  }

  setCameraPublication(enabled: boolean): void {
    this.cameraPublication = enabled
    this.applyPublication(this.cameraSender?.track ?? null, enabled)
  }

  async setMicrophoneTrack(
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): Promise<void> {
    if (this.microphoneSender) {
      await this.microphoneSender.replaceTrack(track)
      this.applyPublication(track, this.microphonePublication)
      if (track && stream) {
        await this.attachSender(this.microphoneSender, {
          sender: this.localPeerId,
          kind: 'audio',
          streamId: stream.id,
        })
      }
      return
    }
    if (track && stream) {
      const sender = this.pc.addTrack(track, stream)
      this.microphoneSender = sender
      this.applyPublication(track, this.microphonePublication)
      await this.attachSender(sender, {
        sender: this.localPeerId,
        kind: 'audio',
        streamId: stream.id,
      })
    }
  }

  async setVideoTrack(track: MediaStreamTrack | null, stream: MediaStream | null): Promise<void> {
    await this.setDisplayTrack(track, stream)
  }

  async setDisplayTrack(track: MediaStreamTrack | null, stream: MediaStream | null): Promise<void> {
    await this.replaceOrAddSender('display', track, stream)
  }

  async setCameraTrack(track: MediaStreamTrack | null, stream: MediaStream | null): Promise<void> {
    await this.replaceOrAddSender('camera', track, stream)
  }

  getAdaptiveSenders(): {
    display: RTCRtpSender | null
    camera: RTCRtpSender | null
    audio: RTCRtpSender | null
  } {
    return { display: this.displaySender, camera: this.cameraSender, audio: this.microphoneSender }
  }

  async collectAdaptiveStats(): Promise<RTCStatsReport | null> {
    try {
      return await this.pc.getStats()
    } catch (error) {
      console.warn('peer link getStats failed', error)
      return null
    }
  }

  async applyDisplayProfile(profile: ScreenProfile): Promise<boolean> {
    return this.applyVideoSenderProfile(this.displaySender, {
      maxBitrate: profile.maxBitrate,
      maxFramerate: profile.maxFramerate,
      maxHeight: profile.maxHeight,
      active: true,
      degradationPreference: profile.degradationPreference,
    })
  }

  async applyCameraProfile(profile: CameraProfile): Promise<boolean> {
    return this.applyVideoSenderProfile(this.cameraSender, {
      maxBitrate: profile.maxBitrate,
      maxFramerate: profile.maxFramerate,
      maxHeight: profile.maxHeight,
      active: profile.active,
      degradationPreference: profile.degradationPreference,
    })
  }

  async setCameraTransportEnabled(enabled: boolean): Promise<boolean> {
    return this.applyVideoSenderProfile(this.cameraSender, { active: enabled })
  }

  async applyAudioProfile(profile: AudioProfile): Promise<boolean> {
    const { audio } = this.getAdaptiveSenders()
    if (!audio?.getParameters || !audio.setParameters) return false
    try {
      const params = audio.getParameters()
      if (!params.encodings?.length) return false
      const encoding = params.encodings[0]
      encoding.maxBitrate = profile.maxBitrate
      encoding.priority = profile.priority
      if ('networkPriority' in encoding) encoding.networkPriority = profile.priority
      await audio.setParameters(params)
      return true
    } catch (error) {
      console.warn('audio setParameters failed', error)
      return false
    }
  }

  private hintDisplayTrack(kind: 'display' | 'camera', track: MediaStreamTrack | null): void {
    if (kind !== 'display' || !track) return
    try {
      track.contentHint = 'detail'
    } catch {
      // ignore
    }
  }

  private async replaceOrAddSender(
    kind: 'display' | 'camera',
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): Promise<void> {
    this.hintDisplayTrack(kind, track)
    const existing = kind === 'display' ? this.displaySender : this.cameraSender
    if (existing) {
      await existing.replaceTrack(track)
      if (kind === 'camera') this.applyPublication(track, this.cameraPublication)
      if (track && stream) {
        await this.attachSender(existing, {
          sender: this.localPeerId,
          kind: kind === 'display' ? 'screen' : 'camera',
          streamId: stream.id,
        })
      }
      return
    }
    if (kind === 'display') {
      const found = this.pc
        .getSenders()
        .find((item) => item.track?.kind === 'video' && item !== this.cameraSender)
      if (found) {
        this.displaySender = found
        await found.replaceTrack(track)
        if (track && stream) {
          await this.attachSender(found, {
            sender: this.localPeerId,
            kind: 'screen',
            streamId: stream.id,
          })
        }
        return
      }
    }
    if (track && stream) {
      const sender = this.pc.addTrack(track, stream)
      if (kind === 'display') this.displaySender = sender
      else this.cameraSender = sender
      if (kind === 'camera') this.applyPublication(track, this.cameraPublication)
      await this.attachSender(sender, {
        sender: this.localPeerId,
        kind: kind === 'display' ? 'screen' : 'camera',
        streamId: stream.id,
      })
    }
  }

  async createLocalOffer(): Promise<RTCSessionDescriptionInit> {
    this.suppressNegotiation = true
    const offer = await this.pc.createOffer()
    await this.pc.setLocalDescription(offer)
    return cloneSessionDescription(this.pc.localDescription ?? offer)
  }

  async createLocalAnswer(): Promise<RTCSessionDescriptionInit> {
    this.suppressNegotiation = true
    const answer = await this.pc.createAnswer()
    await this.pc.setLocalDescription(answer)
    return cloneSessionDescription(this.pc.localDescription ?? answer)
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (desc.type === 'offer') {
      this.remoteOfferHasUsableIpv6 = sdpHasUsableIpv6Candidate(desc.sdp)
    }
    await this.pc.setRemoteDescription(dropUnusableIpv6IceCandidates(desc, this.keepRemoteIpv6()))
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (isUnusableIpv6IceCandidate(candidate, this.keepRemoteIpv6())) return
    await this.pc.addIceCandidate(candidate)
  }

  private keepRemoteIpv6(): boolean {
    if (!this.keepRoutableIpv6) return false
    const sdp = this.pc.localDescription?.sdp
    if (!sdpHasIceCandidate(sdp)) return true
    return sdpHasUsableIpv6Candidate(sdp)
  }

  async handleRemoteSdp(
    desc: RTCSessionDescriptionInit,
  ): Promise<RTCSessionDescriptionInit | null> {
    const offerCollision =
      desc.type === 'offer' && (this.makingOffer || this.pc.signalingState !== 'stable')
    this.ignoreOffer = !this.polite && offerCollision
    if (this.ignoreOffer) return null
    await this.setRemoteDescription(desc)
    if (desc.type === 'offer') {
      await this.pc.setLocalDescription()
      return this.pc.localDescription
    }
    return null
  }

  async waitForIceGatheringComplete(): Promise<void> {
    if (this.pc.iceGatheringState === 'complete') return
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        this.pc.removeEventListener('icegatheringstatechange', onStateChange)
        clearTimeout(timeoutId)
        resolve()
      }
      const onStateChange = (): void => {
        if (this.pc.iceGatheringState === 'complete') finish()
      }
      const timeoutId = setTimeout(() => {
        this.gatheringTimedOut = true
        console.warn('ICE gathering timed out; continuing with current candidates')
        finish()
      }, ICE_GATHERING_TIMEOUT_MS)
      this.pc.addEventListener('icegatheringstatechange', onStateChange)
      onStateChange()
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.clearMotionFlush()
    this.pendingMotion = null
    try {
      this.pc.close()
    } catch {
      // ignore
    }
  }

  private bindControl(channel: RTCDataChannel): void {
    channel.onmessage = (event: MessageEvent<string>): void => {
      const msg = parseControlMessage(String(event.data))
      if (msg) this.events.onControl(msg)
    }
    let opened = false
    const notifyOpen = (): void => {
      if (opened) return
      opened = true
      this.events.onControlOpen()
    }
    channel.onopen = notifyOpen
    if (channel.readyState === 'open') queueMicrotask(notifyOpen)
  }

  private bindRemoteInput(channel: RTCDataChannel, kind: 'motion' | 'action'): void {
    channel.onmessage = (event: MessageEvent<string>): void => {
      const raw = String(event.data)
      if (kind === 'motion') this.events.onRemoteInputMotion?.(raw)
      else this.events.onRemoteInputAction?.(raw)
    }
    if (kind !== 'motion') return
    try {
      channel.bufferedAmountLowThreshold = MOTION_BACKPRESSURE_BYTES
      channel.onbufferedamountlow = (): void => {
        this.flushPendingMotion()
      }
    } catch {
      // ignore
    }
  }

  private scheduleMotionFlush(): void {
    if (this.motionFlushTimer !== null) return
    this.motionFlushTimer = setTimeout(() => {
      this.motionFlushTimer = null
      this.flushPendingMotion()
    }, 16)
  }

  private clearMotionFlush(): void {
    if (this.motionFlushTimer === null) return
    clearTimeout(this.motionFlushTimer)
    this.motionFlushTimer = null
  }

  private flushPendingMotion(): void {
    const pending = this.pendingMotion
    if (pending === null) return
    if (this.motionBufferedAmount > MOTION_BACKPRESSURE_BYTES) {
      this.scheduleMotionFlush()
      return
    }
    this.pendingMotion = null
    this.flushMotion(pending)
  }

  private flushMotion(raw: string): boolean {
    if (!this.remoteInputMotion || this.remoteInputMotion.readyState !== 'open') return false
    try {
      this.remoteInputMotion.send(raw)
      return true
    } catch (error) {
      console.warn('remote-input motion send failed', error)
      return false
    }
  }

  private async applyVideoSenderProfile(
    sender: RTCRtpSender | null,
    profile: {
      maxBitrate?: number
      maxFramerate?: number
      maxHeight?: number | null
      active?: boolean
      degradationPreference?: ScreenProfile['degradationPreference']
    },
  ): Promise<boolean> {
    if (!sender?.getParameters || !sender.setParameters) return false
    try {
      const params = sender.getParameters()
      if (!params.encodings?.length) return false
      const encoding = params.encodings[0]
      if (profile.maxBitrate !== undefined) encoding.maxBitrate = profile.maxBitrate
      if (profile.maxFramerate !== undefined) encoding.maxFramerate = profile.maxFramerate
      if (profile.maxHeight !== undefined) {
        const height = sender.track?.getSettings?.().height
        encoding.scaleResolutionDownBy = scaleResolutionDownBy(height, profile.maxHeight)
      }
      if (profile.active !== undefined) encoding.active = profile.active
      if (profile.degradationPreference)
        params.degradationPreference = profile.degradationPreference
      await sender.setParameters(params)
      return true
    } catch (error) {
      console.warn('video setParameters failed', error)
      return false
    }
  }

  private bindBoard(channel: RTCDataChannel): void {
    channel.onmessage = (event: MessageEvent<string>): void => {
      this.events.onBoardMessage?.(String(event.data))
    }
    let opened = false
    const notifyOpen = (): void => {
      if (opened) return
      opened = true
      this.events.onBoardOpen?.()
    }
    channel.onopen = notifyOpen
    if (channel.readyState === 'open') queueMicrotask(notifyOpen)
  }

  private bindBoardBlob(channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer'
    channel.onmessage = (event: MessageEvent<ArrayBuffer | string>): void => {
      if (event.data instanceof ArrayBuffer) this.events.onBoardBlob?.(event.data)
    }
  }

  private bindMls(channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer'
    channel.onmessage = (event: MessageEvent<ArrayBuffer | string>): void => {
      const frame = decodeMlsFrame(event.data)
      if (frame) this.events.onMlsFrame?.(frame)
    }
    let opened = false
    const notifyOpen = (): void => {
      if (opened) return
      opened = true
      this.events.onMlsOpen?.()
    }
    channel.onopen = notifyOpen
    if (channel.readyState === 'open') queueMicrotask(notifyOpen)
  }

  private async attachSender(sender: RTCRtpSender, identity: MediaStreamIdentity): Promise<void> {
    this.extraSenders.set(sender, identity)
    this.preferVideoCodecs(sender, identity.kind)
    await this.pushSender(sender, identity)
  }

  private preferVideoCodecs(sender: RTCRtpSender, kind: MediaStreamIdentity['kind']): void {
    if (kind === 'audio') return
    const transceiver = this.pc.getTransceivers?.().find((item) => item.sender === sender)
    const capabilities = (
      globalThis as {
        RTCRtpSender?: { getCapabilities?: (kind: string) => RTCRtpCapabilities | null }
      }
    ).RTCRtpSender?.getCapabilities?.('video')
    if (!transceiver?.setCodecPreferences || !capabilities) return
    const rank = (mime: string): number => {
      const type = mime.toLowerCase()
      if (type === 'video/vp8') return 0
      if (type === 'video/vp9') return 1
      if (type.includes('h264')) return 2
      return 3
    }
    try {
      transceiver.setCodecPreferences(
        [...capabilities.codecs].sort((left, right) => rank(left.mimeType) - rank(right.mimeType)),
      )
    } catch {
      // ignore
    }
  }

  async attachReceiver(receiver: RTCRtpReceiver, identity: MediaStreamIdentity): Promise<void> {
    this.extraReceivers = this.extraReceivers.filter((item) => item.receiver !== receiver)
    this.extraReceivers.push({
      receiver,
      streamId: identity.streamId,
      trackKind: identity.kind === 'audio' ? 'audio' : 'video',
      identity,
    })
    await this.pushReceiver(receiver, identity)
  }

  private holdPlaintextTrack(track: MediaStreamTrack | null): void {
    if (!track) return
    if (!this.heldEnabled.has(track)) this.heldEnabled.set(track, track.enabled)
    track.enabled = false
  }

  private releaseHeldTrack(track: MediaStreamTrack | null): void {
    if (!track || !this.heldEnabled.has(track)) return
    const held = this.heldEnabled.get(track) ?? false
    this.heldEnabled.delete(track)
    if (this.microphoneSender?.track === track) {
      track.enabled = this.microphonePublication
      return
    }
    if (this.cameraSender?.track === track) {
      track.enabled = this.cameraPublication
      return
    }
    track.enabled = held
  }

  private applyPublication(track: MediaStreamTrack | null, enabled: boolean): void {
    if (!track) return
    if (this.heldEnabled.has(track)) {
      track.enabled = false
      return
    }
    track.enabled = enabled
  }

  private async pushSender(sender: RTCRtpSender, identity: MediaStreamIdentity): Promise<void> {
    if (this.requireMediaE2ee && !this.mediaE2ee) {
      this.holdPlaintextTrack(sender.track)
      console.warn('media e2ee required; holding sender until transform is attached')
      return
    }
    if (!this.mediaE2ee) return
    try {
      await this.mediaE2ee.attachSender(sender, identity)
      this.releaseHeldTrack(sender.track)
    } catch (error) {
      if (this.requireMediaE2ee) this.holdPlaintextTrack(sender.track)
      console.warn('media e2ee attach sender failed', error)
    }
  }

  private async pushReceiver(
    receiver: RTCRtpReceiver,
    identity: MediaStreamIdentity,
  ): Promise<void> {
    if (this.requireMediaE2ee && !this.mediaE2ee) {
      this.holdPlaintextTrack(receiver.track)
      console.warn('media e2ee required; holding receiver until transform is attached')
      return
    }
    if (!this.mediaE2ee) return
    try {
      await this.mediaE2ee.attachReceiver(receiver, identity)
      this.releaseHeldTrack(receiver.track)
    } catch (error) {
      if (this.requireMediaE2ee) this.holdPlaintextTrack(receiver.track)
      console.warn('media e2ee attach receiver failed', error)
    }
  }

  private async onNegotiationNeeded(): Promise<void> {
    if (this.closed || this.suppressNegotiation) return
    if (!this.remotePeerId) {
      this.negotiationPending = true
      return
    }
    this.negotiationPending = false
    try {
      this.makingOffer = true
      await this.pc.setLocalDescription()
      if (this.pc.localDescription) {
        this.events.onNegotiationOffer(this.pc.localDescription)
      }
    } catch (error) {
      console.error(error)
    } finally {
      this.makingOffer = false
    }
  }
}
