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

  it('does not replace a sender track when the camera source is unchanged', async () => {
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
    const sendMids = vi.fn()
    vi.stubGlobal('RTCPeerConnection', MockPc)
    vi.stubGlobal('window', {
      KiwiApi: {
        sendCallLoopIce: vi.fn(),
        sendCallLoopOffer: vi.fn(),
        sendCallCameraMids: sendMids,
      },
    })
    const loopback = new CallLoopback()
    await loopback.start()
    const track = { id: 'cam-1', kind: 'video', readyState: 'live' } as MediaStreamTrack
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream
    await loopback.setVideoSources([{ peerId: 'local', stream }])
    await Promise.resolve()
    sendMids.mockClear()
    await loopback.setVideoSources([{ peerId: 'local', stream }])
    await Promise.resolve()
    expect(senders).toHaveLength(1)
    expect(senders[0].replaceTrack).not.toHaveBeenCalled()
    expect(sendMids).not.toHaveBeenCalled()
    loopback.close()
  })

  it('removes a peer sender when the camera source is turned off', async () => {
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
    const track = { id: 'cam-1', kind: 'video', readyState: 'live' } as MediaStreamTrack
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream
    await loopback.setVideoSources([{ peerId: 'local', stream }])
    const pc = (loopback as unknown as { pc: MockPc }).pc
    await loopback.setVideoSources([])
    expect(pc.removeTrack).toHaveBeenCalledWith(senders[0])
    loopback.close()
  })
})
