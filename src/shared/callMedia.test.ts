import { describe, expect, it } from 'vitest'
import { isCallMainSender, isCallOverlaySender, parseCallMediaCommandRequest } from './callMedia'

describe('parseCallMediaCommandRequest', () => {
  it('accepts a valid overlay command', () => {
    expect(
      parseCallMediaCommandRequest({
        requestId: 'r1',
        sessionGeneration: 2,
        command: { type: 'set-microphone', deviceId: 'mic-1' },
      }),
    ).toEqual({
      requestId: 'r1',
      sessionGeneration: 2,
      command: { type: 'set-microphone', deviceId: 'mic-1' },
    })
  })

  it('rejects malformed commands and stale-looking payloads', () => {
    expect(
      parseCallMediaCommandRequest({ requestId: 'r1', command: { type: 'set-camera' } }),
    ).toBeNull()
    expect(
      parseCallMediaCommandRequest({
        requestId: 'r1',
        sessionGeneration: 1,
        command: { type: 'delete-background', backgroundId: '../etc' },
      }),
    ).toBeNull()
  })

  it('accepts overlay senders and rejects other windows', () => {
    expect(isCallOverlaySender(7, 7)).toBe(true)
    expect(isCallOverlaySender(8, 7)).toBe(false)
    expect(isCallOverlaySender(7, null)).toBe(false)
    expect(isCallMainSender(3, 3)).toBe(true)
    expect(isCallMainSender(4, 3)).toBe(false)
  })
})
