import type { CallCameraMid } from '../callTypes'
import { cloneSessionDescription } from '../Utils'

export type LoopbackTrackSource = {
  peerId: string
  stream: MediaStream
}

const LOOPBACK_RTC_CONFIG: RTCConfiguration = { iceServers: [] }

export class CallLoopback {
  private pc: RTCPeerConnection | null = null
  private sendersByPeer = new Map<string, RTCRtpSender>()
  private attachedTracks = new Map<string, MediaStreamTrack | null>()
  private trackPeerIds = new Map<string, string>()
  private pendingIce: RTCIceCandidateInit[] = []
  private makingOffer = false
  private needsOffer = false

  async start(): Promise<void> {
    if (this.pc) return
    const pc = new RTCPeerConnection(LOOPBACK_RTC_CONFIG)
    this.pc = pc
    pc.onicecandidate = (event): void => {
      if (event.candidate) {
        window.KiwiApi.sendCallLoopIce?.(event.candidate.toJSON())
      }
    }
    pc.onnegotiationneeded = (): void => {
      void this.createAndSendOffer()
    }
  }

  async setVideoSources(sources: LoopbackTrackSource[]): Promise<void> {
    const pc = this.pc
    if (!pc) return
    const wanted = new Set(sources.map((source) => source.peerId))
    let tracksChanged = false
    let sendersChanged = false
    for (const source of sources) {
      const track =
        source.stream.getVideoTracks().find((item) => item.readyState !== 'ended') ?? null
      const existing = this.sendersByPeer.get(source.peerId)
      if (existing) {
        const attached = this.attachedTracks.get(source.peerId) ?? existing.track
        if (!this.isSameLiveTrack(attached, track)) {
          const previousId = attached?.id
          await existing.replaceTrack(track)
          this.attachedTracks.set(source.peerId, track)
          if (previousId) this.trackPeerIds.delete(previousId)
          if (track) this.trackPeerIds.set(track.id, source.peerId)
          tracksChanged = true
        }
        continue
      }
      if (!track) continue
      const sender = pc.addTrack(track, source.stream)
      this.sendersByPeer.set(source.peerId, sender)
      this.attachedTracks.set(source.peerId, track)
      this.trackPeerIds.set(track.id, source.peerId)
      tracksChanged = true
      sendersChanged = true
    }
    for (const [peerId, sender] of this.sendersByPeer) {
      if (wanted.has(peerId)) continue
      const attached = this.attachedTracks.get(peerId) ?? sender.track
      if (attached) this.trackPeerIds.delete(attached.id)
      pc.removeTrack(sender)
      this.sendersByPeer.delete(peerId)
      this.attachedTracks.delete(peerId)
      tracksChanged = true
      sendersChanged = true
    }
    if (tracksChanged) this.publishMids()
    if (sendersChanged) void this.createAndSendOffer()
  }

  async handleAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    const pc = this.pc
    if (!pc) return
    await pc.setRemoteDescription(sdp)
    await this.flushIce()
    if (this.needsOffer) {
      this.needsOffer = false
      void this.createAndSendOffer()
    }
  }

  async addIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc?.remoteDescription) {
      this.pendingIce.push(candidate)
      return
    }
    await this.pc.addIceCandidate(candidate)
  }

  close(): void {
    this.pc?.close()
    this.pc = null
    this.sendersByPeer.clear()
    this.attachedTracks.clear()
    this.trackPeerIds.clear()
    this.pendingIce = []
    this.makingOffer = false
    this.needsOffer = false
  }

  private async createAndSendOffer(): Promise<void> {
    const pc = this.pc
    if (!pc) return
    if (this.makingOffer || pc.signalingState !== 'stable') {
      this.needsOffer = true
      return
    }
    try {
      this.makingOffer = true
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      this.publishMids()
      const local = pc.localDescription ?? offer
      window.KiwiApi.sendCallLoopOffer?.(cloneSessionDescription(local))
    } catch (error) {
      console.error(error)
    } finally {
      this.makingOffer = false
      if (this.needsOffer && pc.signalingState === 'stable') {
        this.needsOffer = false
        void this.createAndSendOffer()
      }
    }
  }

  private publishMids(): void {
    const pc = this.pc
    if (!pc) return
    const mids: CallCameraMid[] = []
    for (const transceiver of pc.getTransceivers()) {
      const track = transceiver.sender.track
      const peerId = [...this.sendersByPeer.entries()].find(
        ([, sender]) => sender === transceiver.sender,
      )?.[0]
      if (!peerId || !transceiver.mid) continue
      if (track) this.trackPeerIds.set(track.id, peerId)
      mids.push({ mid: transceiver.mid, peerId })
    }
    window.KiwiApi.sendCallCameraMids?.(mids)
  }

  private isSameLiveTrack(
    current: MediaStreamTrack | null | undefined,
    next: MediaStreamTrack | null,
  ): boolean {
    if (current === next) return true
    if (!current || !next) return false
    return current.id === next.id && current.readyState !== 'ended' && next.readyState !== 'ended'
  }

  private async flushIce(): Promise<void> {
    const pc = this.pc
    if (!pc) return
    const queued = this.pendingIce
    this.pendingIce = []
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate)
    }
  }
}
