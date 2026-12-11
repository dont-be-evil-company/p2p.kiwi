import { fromBase64Url, toBase64Url } from './constants'

const SECRET_BYTES = 32

export type InviteCrypto = {
  roomId: string
  bootstrapSecret: string
  coordinatorPublicKey: string
}

export const randomInviteCrypto = (coordinatorPublicKey: Uint8Array): InviteCrypto => {
  if (coordinatorPublicKey.length !== 32) {
    throw new Error('coordinator public key must be 32 bytes')
  }
  const roomId = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const bootstrapSecret = toBase64Url(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)))
  return {
    roomId,
    bootstrapSecret,
    coordinatorPublicKey: toBase64Url(coordinatorPublicKey),
  }
}

export const encodeInviteFragment = (invite: InviteCrypto): string =>
  `${invite.roomId}.${invite.bootstrapSecret}.${invite.coordinatorPublicKey}`

export const parseInviteFragment = (fragment: string | null | undefined): InviteCrypto | null => {
  if (!fragment) return null
  const value = fragment.startsWith('#') ? fragment.slice(1) : fragment
  const parts = value.split('.')
  if (parts.length !== 3) return null
  const [roomId, bootstrapSecret, coordinatorPublicKey] = parts
  if (!roomId || !bootstrapSecret || !coordinatorPublicKey) return null
  let secret: Uint8Array
  let coordinator: Uint8Array
  try {
    secret = fromBase64Url(bootstrapSecret)
    coordinator = fromBase64Url(coordinatorPublicKey)
  } catch {
    return null
  }
  if (secret.length < 16 || coordinator.length !== 32) return null
  return { roomId, bootstrapSecret, coordinatorPublicKey }
}

export const stripInviteFragment = (url: string): string => {
  const hash = url.indexOf('#')
  return hash === -1 ? url : url.slice(0, hash)
}

export const appendInviteFragment = (url: string, invite: InviteCrypto): string =>
  `${stripInviteFragment(url)}#${encodeInviteFragment(invite)}`
