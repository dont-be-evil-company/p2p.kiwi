import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { ed25519, x25519 } from '@noble/curves/ed25519.js'

const VERSION = 1
const KEY_INFO = 'p2p.kiwi/v1/envelope-key'

export type EnvelopeFields = {
  senderPublicKey: Uint8Array
  recipientPublicKey: Uint8Array
  callId: string
  signalType: string
  messageId: Uint8Array
  ephemeralPublicKey: Uint8Array
  nonce: Uint8Array
  ciphertext: Uint8Array
  tag: Uint8Array
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const u16 = (value: number): Uint8Array => {
  const out = new Uint8Array(2)
  new DataView(out.buffer).setUint16(0, value)
  return out
}

const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

const headerTranscript = (fields: EnvelopeFields): Uint8Array =>
  concat([
    Uint8Array.of(VERSION),
    fields.senderPublicKey,
    fields.recipientPublicKey,
    fields.messageId,
    fields.ephemeralPublicKey,
    fields.nonce,
    u16(text(fields.callId).length),
    text(fields.callId),
    u16(text(fields.signalType).length),
    text(fields.signalType),
  ])

/** Header, ciphertext, and tag. The signature covers this whole transcript. */
export const envelopeTranscript = (fields: EnvelopeFields): Uint8Array =>
  concat([headerTranscript(fields), u32(fields.ciphertext.length), fields.ciphertext, fields.tag])

const aesKey = (shared: Uint8Array, messageId: Uint8Array): Buffer =>
  Buffer.from(hkdfSync('sha256', shared, messageId, KEY_INFO, 32))

export const encryptEnvelope = (opts: {
  senderSecret: Uint8Array
  senderPublicKey: Uint8Array
  recipientPublicKey: Uint8Array
  callId: string
  signalType: string
  payload: unknown
  messageId?: Uint8Array
}): string => {
  if (opts.senderPublicKey.length !== 32 || opts.recipientPublicKey.length !== 32) {
    throw new Error('device key must be 32 bytes')
  }
  const messageId = opts.messageId ?? new Uint8Array(randomBytes(16))
  const ephemeral = x25519.keygen()
  const recipientX = ed25519.utils.toMontgomery(opts.recipientPublicKey)
  const shared = x25519.getSharedSecret(ephemeral.secretKey, recipientX)
  const nonce = new Uint8Array(randomBytes(12))
  const header: EnvelopeFields = {
    senderPublicKey: opts.senderPublicKey,
    recipientPublicKey: opts.recipientPublicKey,
    callId: opts.callId,
    signalType: opts.signalType,
    messageId,
    ephemeralPublicKey: ephemeral.publicKey,
    nonce,
    ciphertext: new Uint8Array(),
    tag: new Uint8Array(16),
  }
  const aad = headerTranscript(header)
  const cipher = createCipheriv('aes-256-gcm', aesKey(shared, messageId), nonce)
  cipher.setAAD(aad)
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(opts.payload), 'utf8')),
    cipher.final(),
  ])
  const tag = new Uint8Array(cipher.getAuthTag())
  const signed = envelopeTranscript({ ...header, ciphertext: new Uint8Array(encrypted), tag })
  const signature = ed25519.sign(signed, opts.senderSecret)
  return Buffer.from(concat([signed, signature])).toString('base64')
}

const read = (raw: Uint8Array, offset: number, length: number): Uint8Array => {
  if (offset + length > raw.length) throw new Error('truncated envelope')
  return raw.subarray(offset, offset + length)
}

export const decryptEnvelope = (opts: {
  recipientSecret: Uint8Array
  recipientPublicKey: Uint8Array
  expectedSenderPublicKey: Uint8Array
  callId: string
  signalType: string
  ciphertextB64: string
  seen: Set<string>
}): unknown => {
  const raw = new Uint8Array(Buffer.from(opts.ciphertextB64, 'base64'))
  if (raw[0] !== VERSION) throw new Error('unsupported envelope version')
  let offset = 1
  const senderPublicKey = read(raw, offset, 32)
  offset += 32
  const recipientPublicKey = read(raw, offset, 32)
  offset += 32
  const messageId = read(raw, offset, 16)
  offset += 16
  const ephemeralPublicKey = read(raw, offset, 32)
  offset += 32
  const nonce = read(raw, offset, 12)
  offset += 12
  const callLen = new DataView(raw.buffer, raw.byteOffset + offset, 2).getUint16(0)
  offset += 2
  const callId = new TextDecoder().decode(read(raw, offset, callLen))
  offset += callLen
  const typeLen = new DataView(raw.buffer, raw.byteOffset + offset, 2).getUint16(0)
  offset += 2
  const signalType = new TextDecoder().decode(read(raw, offset, typeLen))
  offset += typeLen
  const ctLen = new DataView(raw.buffer, raw.byteOffset + offset, 4).getUint32(0)
  offset += 4
  const ciphertext = read(raw, offset, ctLen)
  offset += ctLen
  const tag = read(raw, offset, 16)
  offset += 16
  const signature = read(raw, offset, 64)
  if (offset + 64 !== raw.length) throw new Error('trailing envelope bytes')
  if (callId !== opts.callId || signalType !== opts.signalType) throw new Error('metadata mismatch')
  if (!equal(recipientPublicKey, opts.recipientPublicKey)) throw new Error('recipient mismatch')
  if (!equal(senderPublicKey, opts.expectedSenderPublicKey)) throw new Error('sender mismatch')
  const transcript = raw.subarray(0, raw.length - 64)
  if (!ed25519.verify(signature, transcript, opts.expectedSenderPublicKey)) {
    throw new Error('bad signature')
  }
  const id = Buffer.from(messageId).toString('hex')
  if (opts.seen.has(id)) throw new Error('replay')
  const secret = ed25519.utils.toMontgomerySecret(opts.recipientSecret)
  const shared = x25519.getSharedSecret(secret, ephemeralPublicKey)
  const decipher = createDecipheriv('aes-256-gcm', aesKey(shared, messageId), nonce)
  decipher.setAAD(
    headerTranscript({
      senderPublicKey,
      recipientPublicKey,
      callId,
      signalType,
      messageId,
      ephemeralPublicKey,
      nonce,
      ciphertext,
      tag,
    }),
  )
  decipher.setAuthTag(tag)
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  opts.seen.add(id)
  return JSON.parse(plain.toString('utf8'))
}

const equal = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= left[i]! ^ right[i]!
  return diff === 0
}

export const decodeDeviceKey = (encoded: string): Uint8Array | null => {
  for (const encoding of ['base64', 'base64url'] as const) {
    const bytes = Buffer.from(encoded, encoding)
    if (bytes.length === 32) return new Uint8Array(bytes)
  }
  return null
}

export const encodeDeviceKey = (key: Uint8Array): string => Buffer.from(key).toString('base64')
