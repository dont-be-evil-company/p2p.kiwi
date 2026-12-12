import type { LinkAuthPhase } from './peerAuth'

const MEMBER_PLAINTEXT = new Set(['mls', 'roster', 'mesh-offer', 'mesh-answer'])

/** Handshake and application messages that arrive before they are allowed and must be replayed. */
export const controlShouldWait = (type: string, phase: LinkAuthPhase): boolean => {
  if (type === 'hello' || type === 'hello-auth') return false
  if (phase === 'TransportConnected' || phase === 'BootstrapAuthenticated') {
    return MEMBER_PLAINTEXT.has(type)
  }
  if (phase === 'IdentityBound') return !MEMBER_PLAINTEXT.has(type)
  return false
}

/** Messages that may run before a link has a verified peer identity. */
export const controlPermitted = (type: string, phase: LinkAuthPhase): boolean => {
  if (phase === 'Closed') return false
  if (type === 'hello' || type === 'hello-auth') return true
  if (phase === 'TransportConnected' || phase === 'BootstrapAuthenticated') return false
  if (MEMBER_PLAINTEXT.has(type)) {
    return (
      phase === 'IdentityBound' ||
      phase === 'MlsMembershipVerified' ||
      phase === 'ApplicationAuthorized'
    )
  }
  return phase === 'MlsMembershipVerified' || phase === 'ApplicationAuthorized'
}
