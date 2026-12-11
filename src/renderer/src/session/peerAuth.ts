import { bytesEqual } from '../crypto/bytes'
import { randomChallenge } from '../crypto/inviteProof'

export type LinkAuthPhase =
  | 'TransportConnected'
  | 'BootstrapAuthenticated'
  | 'IdentityBound'
  | 'MlsMembershipVerified'
  | 'ApplicationAuthorized'
  | 'Closed'

export type SessionKind = 'invite-coordinator' | 'invite-joiner' | 'mesh'

export type PeerAuth = {
  phase: LinkAuthPhase
  localPeerId: string
  expectedPeerId: string | null
  boundPeerId: string | null
  localChallenge: Uint8Array
  remoteChallenge: Uint8Array | null
  localDeviceKey: Uint8Array
  remoteDeviceKey: Uint8Array | null
  remotePeerIdClaim: string | null
  sessionKind: SessionKind
  sessionContext: string
  keyPackageDigest: Uint8Array
  remoteKeyPackageDigest: Uint8Array
  proofVerified: boolean
  localProofSent: boolean
  acceptedProof: Uint8Array | null
}

export type HelloClaim = {
  peerId: string
  deviceKey: Uint8Array
  challenge: Uint8Array
}

export const openPeerAuth = (opts: {
  localPeerId: string
  localDeviceKey: Uint8Array
  sessionKind: SessionKind
  sessionContext: string
  expectedPeerId?: string | null
}): PeerAuth => ({
  phase: 'TransportConnected',
  localPeerId: opts.localPeerId,
  expectedPeerId: opts.expectedPeerId ?? null,
  boundPeerId: null,
  localChallenge: randomChallenge(),
  remoteChallenge: null,
  localDeviceKey: opts.localDeviceKey,
  remoteDeviceKey: null,
  remotePeerIdClaim: null,
  sessionKind: opts.sessionKind,
  sessionContext: opts.sessionContext,
  keyPackageDigest: new Uint8Array(),
  remoteKeyPackageDigest: new Uint8Array(),
  proofVerified: false,
  localProofSent: false,
  acceptedProof: null,
})

export const claimHello = (
  auth: PeerAuth,
  claim: HelloClaim,
  policy: { coordinatorDeviceKey: Uint8Array | null; pinnedDeviceKey: Uint8Array | null },
): { ok: true; prove: boolean } | { ok: false; reason: string } => {
  if (auth.phase === 'Closed') return { ok: false, reason: 'link is closed' }
  if (!claim.peerId || claim.peerId === auth.localPeerId) {
    return { ok: false, reason: 'peer claimed the local identity' }
  }
  if (claim.deviceKey.length !== 32 || claim.challenge.length !== 32) {
    return { ok: false, reason: 'malformed hello identity' }
  }
  if (auth.boundPeerId && auth.boundPeerId !== claim.peerId) {
    return { ok: false, reason: 'identity already bound' }
  }
  if (
    auth.boundPeerId === claim.peerId &&
    auth.remoteDeviceKey &&
    bytesEqual(auth.remoteDeviceKey, claim.deviceKey) &&
    auth.remoteChallenge &&
    bytesEqual(auth.remoteChallenge, claim.challenge)
  ) {
    return { ok: true, prove: false }
  }
  if (auth.remoteChallenge && !bytesEqual(auth.remoteChallenge, claim.challenge)) {
    return { ok: false, reason: 'challenge already set' }
  }
  if (auth.remoteDeviceKey && !bytesEqual(auth.remoteDeviceKey, claim.deviceKey)) {
    return { ok: false, reason: 'device key already set' }
  }
  if (auth.sessionKind === 'mesh') {
    if (auth.expectedPeerId && claim.peerId !== auth.expectedPeerId) {
      return { ok: false, reason: 'mesh identity does not match the expected peer' }
    }
    if (!policy.pinnedDeviceKey || !bytesEqual(policy.pinnedDeviceKey, claim.deviceKey)) {
      return { ok: false, reason: 'mesh device key is not pinned' }
    }
  }
  if (auth.sessionKind === 'invite-joiner') {
    if (!policy.coordinatorDeviceKey || !bytesEqual(policy.coordinatorDeviceKey, claim.deviceKey)) {
      return { ok: false, reason: 'coordinator device key does not match the invite' }
    }
  }
  auth.remotePeerIdClaim = claim.peerId
  auth.remoteDeviceKey = claim.deviceKey
  auth.remoteChallenge = claim.challenge
  return { ok: true, prove: auth.remoteChallenge !== null }
}

export const noteRemoteDigest = (auth: PeerAuth, digest: Uint8Array): void => {
  auth.remoteKeyPackageDigest = digest
}

export const markLocalProofSent = (auth: PeerAuth): void => {
  auth.localProofSent = true
}

export const acceptRemoteProof = (
  auth: PeerAuth,
  proof: Uint8Array,
): { ok: true; peerId: string; deviceKey: Uint8Array } | { ok: false; reason: string } => {
  if (auth.phase === 'Closed') return { ok: false, reason: 'link is closed' }
  if (!auth.remotePeerIdClaim || !auth.remoteDeviceKey) {
    return { ok: false, reason: 'hello has not been claimed' }
  }
  if (auth.proofVerified && auth.acceptedProof && bytesEqual(auth.acceptedProof, proof)) {
    return { ok: true, peerId: auth.remotePeerIdClaim, deviceKey: auth.remoteDeviceKey }
  }
  if (auth.proofVerified) return { ok: false, reason: 'proof already accepted' }
  auth.proofVerified = true
  auth.acceptedProof = proof
  if (auth.sessionKind !== 'mesh' && auth.phase === 'TransportConnected') {
    auth.phase = 'BootstrapAuthenticated'
  }
  return { ok: true, peerId: auth.remotePeerIdClaim, deviceKey: auth.remoteDeviceKey }
}

export const bindPeer = (
  auth: PeerAuth,
  takenPeerIds: ReadonlySet<string>,
): { ok: true; peerId: string } | { ok: false; reason: string } => {
  if (!auth.proofVerified || !auth.remotePeerIdClaim) {
    return { ok: false, reason: 'proof is not verified' }
  }
  if (auth.boundPeerId === auth.remotePeerIdClaim) return { ok: true, peerId: auth.boundPeerId }
  if (auth.boundPeerId) return { ok: false, reason: 'identity already bound' }
  if (takenPeerIds.has(auth.remotePeerIdClaim)) {
    return { ok: false, reason: 'peer identity is already bound on another link' }
  }
  auth.boundPeerId = auth.remotePeerIdClaim
  auth.phase = 'IdentityBound'
  return { ok: true, peerId: auth.boundPeerId }
}

export const noteMembership = (auth: PeerAuth): void => {
  if (auth.phase === 'IdentityBound') auth.phase = 'MlsMembershipVerified'
}

export const noteApplicationReady = (auth: PeerAuth): void => {
  if (auth.phase === 'MlsMembershipVerified' || auth.phase === 'IdentityBound') {
    auth.phase = 'ApplicationAuthorized'
  }
}

export const closeAuth = (auth: PeerAuth): void => {
  auth.phase = 'Closed'
  auth.remoteChallenge = null
  auth.acceptedProof = null
}
