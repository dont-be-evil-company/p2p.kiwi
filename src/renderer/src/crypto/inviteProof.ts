import { ed25519 } from '@noble/curves/ed25519.js'
import { asBufferSource, fromBase64Url } from './constants'
import { concatBytes } from './bytes'

const DOMAIN = 'p2p.kiwi/invite-proof/v3'
const MAC_INFO = 'p2p.kiwi/v3/invite-mac-key'
const te = new TextEncoder()

export type ProofTranscript = {
  protocolVersion: number
  roomId: string
  senderChallenge: Uint8Array
  recipientChallenge: Uint8Array
  senderPeerId: string
  recipientPeerId: string
  senderDeviceKey: Uint8Array
  recipientDeviceKey: Uint8Array
  keyPackageDigest: Uint8Array
  sessionContext: string
}

const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

const lengthPrefixed = (bytes: Uint8Array): Uint8Array => concatBytes([u32(bytes.length), bytes])

const lengthPrefixedText = (value: string): Uint8Array => lengthPrefixed(te.encode(value))

/** Domain-separated transcript. Field order is fixed and includes explicit lengths. */
export const encodeProofTranscript = (transcript: ProofTranscript): Uint8Array =>
  concatBytes([
    lengthPrefixedText(DOMAIN),
    u32(transcript.protocolVersion),
    lengthPrefixedText(transcript.roomId),
    lengthPrefixed(transcript.senderChallenge),
    lengthPrefixed(transcript.recipientChallenge),
    lengthPrefixedText(transcript.senderPeerId),
    lengthPrefixedText(transcript.recipientPeerId),
    lengthPrefixed(transcript.senderDeviceKey),
    lengthPrefixed(transcript.recipientDeviceKey),
    lengthPrefixed(transcript.keyPackageDigest),
    lengthPrefixedText(transcript.sessionContext),
  ])

/**
 * HKDF-SHA-256 MAC key for an invite. The key is non-extractable and must never be sent.
 * Callers compare proofs with verifyInviteProof, which uses WebCrypto's constant-time HMAC verify.
 */
export const deriveInviteMacKey = async (
  bootstrapSecret: string,
  roomId: string,
): Promise<CryptoKey> => {
  const ikm = await crypto.subtle.importKey(
    'raw',
    asBufferSource(fromBase64Url(bootstrapSecret)),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: asBufferSource(te.encode(roomId)),
      info: asBufferSource(te.encode(MAC_INFO)),
    },
    ikm,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

export const signInviteProof = async (
  key: CryptoKey,
  transcript: Uint8Array,
): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.sign('HMAC', key, asBufferSource(transcript)))

export const verifyInviteProof = async (
  key: CryptoKey,
  transcript: Uint8Array,
  proof: Uint8Array,
): Promise<boolean> =>
  crypto.subtle.verify('HMAC', key, asBufferSource(proof), asBufferSource(transcript))

export const signDeviceProof = (privateKey: Uint8Array, transcript: Uint8Array): Uint8Array =>
  ed25519.sign(transcript, privateKey)

export const verifyDeviceProof = (
  publicKey: Uint8Array,
  transcript: Uint8Array,
  signature: Uint8Array,
): boolean => {
  try {
    return ed25519.verify(signature, transcript, publicKey)
  } catch {
    return false
  }
}

export const digestBytes = async (bytes: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', asBufferSource(bytes)))

export const randomChallenge = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32))
