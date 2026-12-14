import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519.js'
import { decryptEnvelope, encryptEnvelope } from './envelope'
import { HeldSignals, openIncomingSignal } from './signalTrust'

const pair = () => {
  const secret = ed25519.utils.randomSecretKey()
  return { secret, publicKey: ed25519.getPublicKey(secret) }
}

const seal = (
  sender: { secret: Uint8Array; publicKey: Uint8Array },
  recipient: { publicKey: Uint8Array },
) =>
  encryptEnvelope({
    senderSecret: sender.secret,
    senderPublicKey: sender.publicKey,
    recipientPublicKey: recipient.publicKey,
    callId: 'call',
    signalType: 'offer',
    payload: { type: 'offer', sdp: 'v=0' },
  })

describe('openIncomingSignal', () => {
  it('trusts the pinned key and holds a rotated key until confirm', () => {
    const oldSender = pair()
    const nextSender = pair()
    const recipient = pair()
    const ciphertext = seal(nextSender, recipient)
    const seen = new Set<string>()
    const decrypt = (senderKey: Uint8Array) =>
      decryptEnvelope({
        recipientSecret: recipient.secret,
        recipientPublicKey: recipient.publicKey,
        expectedSenderPublicKey: senderKey,
        callId: 'call',
        signalType: 'offer',
        ciphertextB64: ciphertext,
        seen,
      })
    expect(
      openIncomingSignal({
        expected: oldSender.publicKey,
        pending: nextSender.publicKey,
        decrypt,
      }),
    ).toEqual({ status: 'held', plain: { type: 'offer', sdp: 'v=0' } })
    expect(
      openIncomingSignal({
        expected: nextSender.publicKey,
        pending: null,
        decrypt: (senderKey) =>
          decryptEnvelope({
            recipientSecret: recipient.secret,
            recipientPublicKey: recipient.publicKey,
            expectedSenderPublicKey: senderKey,
            callId: 'call',
            signalType: 'offer',
            ciphertextB64: ciphertext,
            seen: new Set(),
          }),
      }),
    ).toEqual({ status: 'trusted', plain: { type: 'offer', sdp: 'v=0' } })
  })

  it('drops a key that is neither pinned nor waiting for confirm', () => {
    const sender = pair()
    const stranger = pair()
    const recipient = pair()
    const opened = openIncomingSignal({
      expected: stranger.publicKey,
      pending: null,
      decrypt: (senderKey) =>
        decryptEnvelope({
          recipientSecret: recipient.secret,
          recipientPublicKey: recipient.publicKey,
          expectedSenderPublicKey: senderKey,
          callId: 'call',
          signalType: 'offer',
          ciphertextB64: seal(sender, recipient),
          seen: new Set(),
        }),
    })
    expect(opened).toEqual({ status: 'drop' })
  })
})

describe('HeldSignals', () => {
  it('returns signals for the confirmed key and drops an older rotation', () => {
    const held = new HeldSignals<string>()
    held.hold({ senderId: 'peer', key: 'old-pending', id: '1', plain: 'stale' })
    held.drop('peer')
    held.hold({ senderId: 'peer', key: 'next', id: '2', plain: 'offer' })
    held.hold({ senderId: 'other', key: 'next', id: '3', plain: 'other' })
    expect(held.take('peer', 'next')).toEqual([
      { senderId: 'peer', callId: undefined, signalType: undefined, plain: 'offer' },
    ])
    expect(held.take('peer', 'next')).toEqual([])
    expect(held.take('other', 'next')).toEqual([
      { senderId: 'other', callId: undefined, signalType: undefined, plain: 'other' },
    ])
  })
})
