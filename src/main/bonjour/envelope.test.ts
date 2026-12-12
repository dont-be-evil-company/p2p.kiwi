import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519.js'
import { decryptEnvelope, encryptEnvelope } from './envelope'
import { DeviceTrust } from './deviceTrust'

const pair = () => {
  const secret = ed25519.utils.randomSecretKey()
  return { secret, publicKey: ed25519.getPublicKey(secret) }
}

const seal = (
  sender: { secret: Uint8Array; publicKey: Uint8Array },
  recipient: { publicKey: Uint8Array },
  patch: Partial<{ callId: string; signalType: string }> = {},
) =>
  encryptEnvelope({
    senderSecret: sender.secret,
    senderPublicKey: sender.publicKey,
    recipientPublicKey: recipient.publicKey,
    callId: patch.callId ?? 'call',
    signalType: patch.signalType ?? 'offer',
    payload: { type: 'offer', sdp: 'v=0' },
  })

const open = (
  recipient: { secret: Uint8Array; publicKey: Uint8Array },
  senderKey: Uint8Array,
  ciphertext: string,
  seen = new Set<string>(),
  patch: Partial<{ callId: string; signalType: string }> = {},
) =>
  decryptEnvelope({
    recipientSecret: recipient.secret,
    recipientPublicKey: recipient.publicKey,
    expectedSenderPublicKey: senderKey,
    callId: patch.callId ?? 'call',
    signalType: patch.signalType ?? 'offer',
    ciphertextB64: ciphertext,
    seen,
  })

describe('signed envelopes', () => {
  it('decrypts a signed offer', () => {
    const sender = pair()
    const recipient = pair()
    const plain = open(recipient, sender.publicKey, seal(sender, recipient))
    expect(plain).toEqual({ type: 'offer', sdp: 'v=0' })
  })

  it('rejects unsigned, legacy, wrong sender, unknown, mutated, cross-call, cross-recipient, and replayed envelopes', () => {
    const sender = pair()
    const recipient = pair()
    const other = pair()
    const ciphertext = seal(sender, recipient)
    const seen = new Set<string>()
    expect(open(recipient, sender.publicKey, ciphertext, seen)).toEqual({
      type: 'offer',
      sdp: 'v=0',
    })
    expect(() => open(recipient, sender.publicKey, ciphertext, seen)).toThrow(/replay/)
    expect(() => open(recipient, other.publicKey, ciphertext)).toThrow(/sender/)
    expect(() =>
      open(recipient, sender.publicKey, ciphertext, new Set(), { callId: 'other' }),
    ).toThrow(/metadata/)
    expect(() =>
      open(recipient, sender.publicKey, ciphertext, new Set(), { signalType: 'answer' }),
    ).toThrow(/metadata/)
    expect(() => open(other, sender.publicKey, seal(sender, recipient))).toThrow(/recipient/)
    const legacy = Buffer.concat([
      Buffer.from(sender.publicKey),
      Buffer.alloc(12),
      Buffer.alloc(16),
      Buffer.from('nope'),
    ]).toString('base64')
    expect(() => open(recipient, sender.publicKey, legacy)).toThrow()
    const bytes = Buffer.from(ciphertext, 'base64')
    bytes[bytes.length - 1]! ^= 0xff
    expect(() => open(recipient, sender.publicKey, bytes.toString('base64'))).toThrow()
    bytes[0] = 0
    expect(() => open(recipient, sender.publicKey, bytes.toString('base64'))).toThrow(/version/)
  })
})

describe('device pins', () => {
  it('keeps the first key when a later server key changes', () => {
    const trust = new DeviceTrust()
    const first = Buffer.from(pair().publicKey).toString('base64')
    const next = Buffer.from(pair().publicKey).toString('base64')
    expect(trust.observe('peer', first)).toBe('pinned')
    expect(trust.observe('peer', next)).toBe('held')
    expect(trust.expected('peer')).toBe(first)
    expect(trust.allows(next)).toBe(false)
    expect(trust.holds('peer', next)).toBe(true)
    expect(trust.holds('peer', first)).toBe(false)
    expect(trust.confirm('peer')).toBe(true)
    expect(trust.holds('peer', next)).toBe(false)
    expect(trust.expected('peer')).toBe(next)
    expect(trust.allows(next)).toBe(true)
  })

  it('treats base64 and base64url of the same key as one pin', () => {
    const trust = new DeviceTrust()
    const raw = pair().publicKey
    const standard = Buffer.from(raw).toString('base64')
    const url = Buffer.from(raw).toString('base64url')
    expect(trust.observe('peer', standard)).toBe('pinned')
    expect(trust.observe('peer', url)).toBe('unchanged')
    expect(trust.allows(url)).toBe(true)
    expect(trust.holds('peer', url)).toBe(false)
  })

  it('stores a direct-invite coordinator key as verified', () => {
    const trust = new DeviceTrust()
    const key = Buffer.from(pair().publicKey).toString('base64url')
    expect(trust.pinVerified('invite:room', key)).toBe(true)
    expect(trust.allows(key)).toBe(true)
  })
})
