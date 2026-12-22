import { describe, expect, it, vi } from 'vitest'
import { CallLoopback } from './callLoopback'

describe('CallLoopback', () => {
  it('reuses a peer sender when the camera track changes', async () => {
    const senders: Array<{
      track: MediaStreamTrack | null
      replaceTrack: ReturnType<typeof vi.fn>
    }> = []
    class MockPc {
      signalingState = 'stable'
      onicecandidate = null
      onnegotiationneeded = null
      addTrack = vi.fn((track: MediaStreamTrack) => {
        const sender = {
          track,
          replaceTrack: vi.fn(async (next: MediaStreamTrack | null) => {
            sender.track = next
          }),
        }
        senders.push(sender)
        return sender
      })
      getSenders = vi.fn(() => senders)
      getTransceivers = vi.fn(() =>
        senders.map((sender, index) => ({ sender, mid: String(index) })),
      )
      removeTrack = vi.fn()
      createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0' }))
      setLocalDescription = vi.fn(async () => undefined)
      close = vi.fn()
    }
    vi.stubGlobal('RTCPeerConnection', MockPc)
    vi.stubGlobal('window', {
      KiwiApi: {
        sendCallLoopIce: vi.fn(),
        sendCallLoopOffer: vi.fn(),
        sendCallCameraMids: vi.fn(),
      },
    })
    const loopback = new CallLoopback()
    await loopback.start()
    const first = { id: 'cam-1', kind: 'video', readyState: 'live' } as MediaStreamTrack
    const second = { id: 'cam-2', kind: 'video', readyState: 'live' } as MediaStreamTrack
    await loopback.setVideoSources([
      { peerId: 'local', stream: { getVideoTracks: () => [first] } as unknown as MediaStream },
    ])
    await loopback.setVideoSources([
      { peerId: 'local', stream: { getVideoTracks: () => [second] } as unknown as MediaStream },
    ])
    expect(senders).toHaveLength(1)
    expect(senders[0].replaceTrack).toHaveBeenCalledWith(second)
    loopback.close()
  })
})
