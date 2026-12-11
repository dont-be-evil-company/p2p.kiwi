import { describe, expect, it } from 'vitest'
import {
  appendInviteFragment,
  encodeInviteFragment,
  parseInviteFragment,
  randomInviteCrypto,
  stripInviteFragment,
} from './invite'
import {
  deriveInviteMacKey,
  encodeProofTranscript,
  signInviteProof,
  verifyInviteProof,
} from './inviteProof'

const coordinator = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32))

describe('invite fragments', () => {
  it('round-trips a bootstrap secret and coordinator key', () => {
    const invite = randomInviteCrypto(coordinator())
    const encoded = encodeInviteFragment(invite)
    expect(parseInviteFragment(encoded)).toEqual(invite)
    expect(parseInviteFragment(`#${encoded}`)).toEqual(invite)
  })

  it('rejects two-part fragments, short secrets, and missing fragments', () => {
    expect(parseInviteFragment(null)).toBeNull()
    expect(parseInviteFragment('roomonly')).toBeNull()
    expect(parseInviteFragment('room.AAAA')).toBeNull()
    const invite = randomInviteCrypto(coordinator())
    expect(parseInviteFragment(`${invite.roomId}.${invite.bootstrapSecret}`)).toBeNull()
  })

  it('never treats the fragment as a path and can strip it for logs', () => {
    const invite = randomInviteCrypto(coordinator())
    const url = appendInviteFragment('kiwi://h/Kiwi/payload', invite)
    expect(url).toContain('#')
    expect(stripInviteFragment(url)).toBe('kiwi://h/Kiwi/payload')
    expect(stripInviteFragment(url)).not.toContain(invite.bootstrapSecret)
  })

  it('accepts a proof for one transcript and rejects reuse in another room', async () => {
    const invite = randomInviteCrypto(coordinator())
    const key = await deriveInviteMacKey(invite.bootstrapSecret, invite.roomId)
    const transcript = encodeProofTranscript({
      protocolVersion: 3,
      roomId: invite.roomId,
      senderChallenge: crypto.getRandomValues(new Uint8Array(32)),
      recipientChallenge: crypto.getRandomValues(new Uint8Array(32)),
      senderPeerId: 'alice',
      recipientPeerId: 'bob',
      senderDeviceKey: crypto.getRandomValues(new Uint8Array(32)),
      recipientDeviceKey: crypto.getRandomValues(new Uint8Array(32)),
      keyPackageDigest: new Uint8Array(),
      sessionContext: `invite:${invite.roomId}`,
    })
    const proof = await signInviteProof(key, transcript)
    expect(await verifyInviteProof(key, transcript, proof)).toBe(true)
    const other = await deriveInviteMacKey(invite.bootstrapSecret, 'other-room')
    expect(await verifyInviteProof(other, transcript, proof)).toBe(false)
    const empty = new Uint8Array()
    expect(await verifyInviteProof(key, transcript, empty)).toBe(false)
  })
})
