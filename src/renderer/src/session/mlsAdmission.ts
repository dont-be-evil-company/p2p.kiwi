import { bytesEqual } from '../crypto/bytes'
import type { LinkAuthPhase } from './peerAuth'

export const HANDSHAKE_QUEUE_CAP = 32
export const HANDSHAKE_TTL_MS = 30_000

export type PendingKeyPackage = {
  linkId: string
  peerId: string
  bytes: Uint8Array
  fingerprint: string
  deviceKey: Uint8Array
  at: number
}

export type AdmissionInput = {
  phase: LinkAuthPhase
  boundPeerId: string | null
  frameFrom: string
  credentialPeerId: string | null
  keyPackageDeviceKey: Uint8Array | null
  boundDeviceKey: Uint8Array | null
  committedDigest: Uint8Array
  packageDigest: Uint8Array | null
  localIsCoordinator: boolean
  alreadyMember: boolean
}

/** A key package that arrives before hello binding has to wait; dropping it leaves chat and media stuck. */
export const keyPackageAwaitingAuth = (
  phase: LinkAuthPhase,
  hasBoundDeviceKey: boolean,
): boolean => {
  if (!hasBoundDeviceKey) return true
  return (
    phase !== 'IdentityBound' &&
    phase !== 'MlsMembershipVerified' &&
    phase !== 'ApplicationAuthorized'
  )
}

export const admitKeyPackage = (
  input: AdmissionInput,
): { ok: true } | { ok: false; reason: string } => {
  if (
    input.phase !== 'IdentityBound' &&
    input.phase !== 'MlsMembershipVerified' &&
    input.phase !== 'ApplicationAuthorized'
  ) {
    return { ok: false, reason: 'link is not authenticated' }
  }
  if (!input.localIsCoordinator) return { ok: false, reason: 'not coordinator' }
  if (!input.boundPeerId || input.frameFrom !== input.boundPeerId) {
    return { ok: false, reason: 'frame sender mismatch' }
  }
  if (!input.credentialPeerId || input.credentialPeerId !== input.boundPeerId) {
    return { ok: false, reason: 'credential mismatch' }
  }
  if (
    !input.keyPackageDeviceKey ||
    !input.boundDeviceKey ||
    !bytesEqual(input.keyPackageDeviceKey, input.boundDeviceKey)
  ) {
    return { ok: false, reason: 'device key mismatch' }
  }
  if (input.committedDigest.length > 0) {
    if (!input.packageDigest || !bytesEqual(input.committedDigest, input.packageDigest)) {
      return { ok: false, reason: 'key package digest mismatch' }
    }
  }
  if (input.alreadyMember) return { ok: false, reason: 'already admitted' }
  return { ok: true }
}

export const enqueueKeyPackage = (
  queued: PendingKeyPackage[],
  item: PendingKeyPackage,
  now = item.at,
): PendingKeyPackage[] => {
  const live = queued.filter((entry) => now - entry.at <= HANDSHAKE_TTL_MS)
  const others = live.filter((entry) => entry.linkId !== item.linkId)
  const mine = live.filter((entry) => entry.linkId === item.linkId)
  return [...others, ...[...mine, item].slice(-HANDSHAKE_QUEUE_CAP)]
}

export const dropLinkPackages = (
  queued: PendingKeyPackage[],
  linkId: string,
): PendingKeyPackage[] => queued.filter((entry) => entry.linkId !== linkId)

export const packagesForLink = (queued: PendingKeyPackage[], linkId: string): PendingKeyPackage[] =>
  queued.filter((entry) => entry.linkId === linkId)
