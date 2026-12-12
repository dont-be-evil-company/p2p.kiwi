import { ed25519 } from '@noble/curves/ed25519.js'
import { describe, expect, it } from 'vitest'
import { CRYPTO_PROTOCOL_VERSION } from '../crypto/constants'
import {
  deriveInviteMacKey,
  encodeProofTranscript,
  signDeviceProof,
  signInviteProof,
  verifyDeviceProof,
  verifyInviteProof,
} from '../crypto/inviteProof'
import {
  admitKeyPackage,
  enqueueKeyPackage,
  keyPackageAwaitingAuth,
  packagesForLink,
} from './mlsAdmission'
import { controlPermitted, controlShouldWait } from './controlGate'
import { acceptRemoteProof, bindPeer, claimHello, noteMembership, openPeerAuth } from './peerAuth'
import {
  authorizeRemoteInput,
  grantRemoteControlState,
  revokeRemoteControlState,
} from './remoteControlState'

const keypair = () => {
  const secret = ed25519.utils.randomSecretKey()
  return { secret, publicKey: ed25519.getPublicKey(secret) }
}

const transcriptFor = (
  sender: { peerId: string; key: Uint8Array; challenge: Uint8Array },
  recipient: { peerId: string; key: Uint8Array; challenge: Uint8Array },
  roomId: string,
) =>
  encodeProofTranscript({
    protocolVersion: CRYPTO_PROTOCOL_VERSION,
    roomId,
    senderChallenge: sender.challenge,
    recipientChallenge: recipient.challenge,
    senderPeerId: sender.peerId,
    recipientPeerId: recipient.peerId,
    senderDeviceKey: sender.key,
    recipientDeviceKey: recipient.key,
    keyPackageDigest: new Uint8Array(),
    sessionContext: `invite:${roomId}`,
  })

describe('trust boundaries', () => {
  it('authenticates an invite link and rejects a proof from another room or connection', async () => {
    const room = 'room-1'
    const mac = await deriveInviteMacKey('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', room)
    const hostKey = keypair()
    const guestKey = keypair()
    const host = openPeerAuth({
      localPeerId: 'host',
      localDeviceKey: hostKey.publicKey,
      sessionKind: 'invite-coordinator',
      sessionContext: `invite:${room}`,
    })
    const guest = openPeerAuth({
      localPeerId: 'guest',
      localDeviceKey: guestKey.publicKey,
      sessionKind: 'invite-joiner',
      sessionContext: `invite:${room}`,
      expectedPeerId: 'bonjour-user',
    })
    expect(guest.boundPeerId).toBeNull()
    expect(guest.expectedPeerId).toBe('bonjour-user')
    expect(controlPermitted('roster', guest.phase)).toBe(false)
    expect(controlShouldWait('mls', guest.phase)).toBe(true)
    expect(controlShouldWait('mesh-offer', guest.phase)).toBe(true)
    expect(controlShouldWait('chat', guest.phase)).toBe(false)
    expect(controlShouldWait('hello', guest.phase)).toBe(false)
    expect(controlShouldWait('chat', 'IdentityBound')).toBe(true)
    expect(controlShouldWait('mls', 'IdentityBound')).toBe(false)
    expect(
      claimHello(
        guest,
        { peerId: 'host', deviceKey: hostKey.publicKey, challenge: host.localChallenge },
        {
          coordinatorDeviceKey: hostKey.publicKey,
          pinnedDeviceKey: null,
        },
      ).ok,
    ).toBe(true)
    expect(
      claimHello(
        host,
        { peerId: 'guest', deviceKey: guestKey.publicKey, challenge: guest.localChallenge },
        {
          coordinatorDeviceKey: null,
          pinnedDeviceKey: null,
        },
      ).ok,
    ).toBe(true)
    const proof = await signInviteProof(
      mac,
      transcriptFor(
        { peerId: 'guest', key: guestKey.publicKey, challenge: guest.localChallenge },
        { peerId: 'host', key: hostKey.publicKey, challenge: host.localChallenge },
        room,
      ),
    )
    const guestTranscript = transcriptFor(
      { peerId: 'guest', key: guestKey.publicKey, challenge: guest.localChallenge },
      { peerId: 'host', key: hostKey.publicKey, challenge: host.localChallenge },
      room,
    )
    expect(await verifyInviteProof(mac, guestTranscript, proof)).toBe(true)
    expect(
      await verifyInviteProof(
        mac,
        transcriptFor(
          { peerId: 'guest', key: guestKey.publicKey, challenge: guest.localChallenge },
          { peerId: 'host', key: hostKey.publicKey, challenge: host.localChallenge },
          'other-room',
        ),
        proof,
      ),
    ).toBe(false)
    expect(
      await verifyInviteProof(
        mac,
        transcriptFor(
          { peerId: 'guest', key: guestKey.publicKey, challenge: guest.localChallenge },
          { peerId: 'host', key: hostKey.publicKey, challenge: host.localChallenge },
          room,
        ),
        new Uint8Array(32),
      ),
    ).toBe(false)
    const accepted = acceptRemoteProof(host, proof)
    expect(accepted.ok).toBe(true)
    expect(bindPeer(host, new Set()).ok).toBe(true)
    expect(host.boundPeerId).toBe('guest')
    expect(
      admitKeyPackage({
        phase: 'TransportConnected',
        boundPeerId: null,
        frameFrom: 'guest',
        credentialPeerId: 'guest',
        keyPackageDeviceKey: guestKey.publicKey,
        boundDeviceKey: guestKey.publicKey,
        committedDigest: new Uint8Array(),
        packageDigest: new Uint8Array(),
        localIsCoordinator: true,
        alreadyMember: false,
      }).ok,
    ).toBe(false)
    expect(keyPackageAwaitingAuth('TransportConnected', false)).toBe(true)
    expect(keyPackageAwaitingAuth('TransportConnected', true)).toBe(true)
    expect(keyPackageAwaitingAuth('IdentityBound', true)).toBe(false)
    noteMembership(host)
    expect(controlPermitted('mls', host.phase)).toBe(true)
    const queued = enqueueKeyPackage(
      enqueueKeyPackage([], {
        linkId: 'link-a',
        peerId: 'guest',
        bytes: Uint8Array.of(1),
        fingerprint: 'fp',
        deviceKey: guestKey.publicKey,
        at: 1,
      }),
      {
        linkId: 'link-b',
        peerId: 'other',
        bytes: Uint8Array.of(2),
        fingerprint: 'fp2',
        deviceKey: hostKey.publicKey,
        at: 1,
      },
    )
    expect(packagesForLink(queued, 'link-a').map((item) => item.peerId)).toEqual(['guest'])
  })

  it('requires a pinned device key on a mesh link', () => {
    const peer = keypair()
    const auth = openPeerAuth({
      localPeerId: 'local',
      localDeviceKey: keypair().publicKey,
      sessionKind: 'mesh',
      sessionContext: 'mesh:room',
      expectedPeerId: 'peer',
    })
    expect(
      claimHello(
        auth,
        { peerId: 'peer', deviceKey: peer.publicKey, challenge: new Uint8Array(32) },
        {
          coordinatorDeviceKey: null,
          pinnedDeviceKey: null,
        },
      ).ok,
    ).toBe(false)
    expect(
      claimHello(
        auth,
        { peerId: 'peer', deviceKey: peer.publicKey, challenge: new Uint8Array(32) },
        {
          coordinatorDeviceKey: null,
          pinnedDeviceKey: peer.publicKey,
        },
      ).ok,
    ).toBe(true)
    const transcript = transcriptFor(
      { peerId: 'peer', key: peer.publicKey, challenge: auth.remoteChallenge! },
      { peerId: 'local', key: auth.localDeviceKey, challenge: auth.localChallenge },
      'room',
    )
    const signature = signDeviceProof(peer.secret, transcript)
    expect(verifyDeviceProof(peer.publicKey, transcript, signature)).toBe(true)
    expect(verifyDeviceProof(keypair().publicKey, transcript, signature)).toBe(false)
  })

  it('injects remote input only for the granted member on the granted link', () => {
    const binding = {
      grantId: 'grant',
      roomId: 'room',
      presenterId: 'presenter',
      controllerFingerprint: 'fp',
      linkId: 'link',
    }
    let map = grantRemoteControlState({}, 'controller', { mouse: true, keyboard: false }, binding)
    const check = (
      peerId: string,
      patch: Partial<Parameters<typeof authorizeRemoteInput>[0]> = {},
    ) =>
      authorizeRemoteInput({
        map,
        peerId,
        kind: 'mouse',
        generation: map[peerId]?.generation ?? map.controller!.generation,
        grantId: binding.grantId,
        roomId: binding.roomId,
        presenterId: binding.presenterId,
        fingerprint: binding.controllerFingerprint,
        linkId: binding.linkId,
        isPresenter: true,
        member: true,
        encrypted: true,
        domain: 'remote-input',
        ...patch,
      })
    expect(check('controller')).toBe(true)
    expect(check('spectator')).toBe(false)
    expect(check('controller', { domain: 'chat' })).toBe(false)
    expect(check('controller', { encrypted: false })).toBe(false)
    expect(check('controller', { linkId: 'reconnected' })).toBe(false)
    map = revokeRemoteControlState(map, 'controller', 'presenter-change')
    expect(check('controller')).toBe(false)
  })
})
