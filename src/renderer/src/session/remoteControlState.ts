import type { RemoteControlGrant, RemoteControlRevokeReason } from './remoteInputProtocol'

export type PeerRemoteControlState = {
  requestedMouse: boolean
  requestedKeyboard: boolean
  mouse: boolean
  keyboard: boolean
  generation: number
  grantId: string
  roomId: string
  presenterId: string
  controllerFingerprint: string
  linkId: string
}

export type GrantBinding = {
  grantId: string
  roomId: string
  presenterId: string
  controllerFingerprint: string
  linkId: string
}

export type RemoteControlMap = Record<string, PeerRemoteControlState>

export const emptyPeerRemoteControl = (): PeerRemoteControlState => ({
  requestedMouse: false,
  requestedKeyboard: false,
  mouse: false,
  keyboard: false,
  generation: 0,
  grantId: '',
  roomId: '',
  presenterId: '',
  controllerFingerprint: '',
  linkId: '',
})

export const getPeerRemoteControl = (
  map: RemoteControlMap,
  peerId: string,
): PeerRemoteControlState => map[peerId] ?? emptyPeerRemoteControl()

export const requestRemoteControlState = (
  map: RemoteControlMap,
  peerId: string,
  mouse: boolean,
  keyboard: boolean,
): RemoteControlMap => {
  const prev = getPeerRemoteControl(map, peerId)
  return {
    ...map,
    [peerId]: {
      ...prev,
      requestedMouse: mouse,
      requestedKeyboard: keyboard,
    },
  }
}

const grantedPeerIds = (map: RemoteControlMap): string[] =>
  Object.entries(map)
    .filter(([, state]) => state.mouse || state.keyboard)
    .map(([id]) => id)

/** v1: at most one controller. Granting another peer revokes the previous. */
export const grantRemoteControlState = (
  map: RemoteControlMap,
  peerId: string,
  grant: RemoteControlGrant,
  binding?: Partial<GrantBinding>,
): RemoteControlMap => {
  const next: RemoteControlMap = { ...map }
  for (const id of grantedPeerIds(next)) {
    if (id === peerId) continue
    const prev = getPeerRemoteControl(next, id)
    next[id] = {
      ...prev,
      mouse: false,
      keyboard: false,
      requestedMouse: false,
      requestedKeyboard: false,
      grantId: '',
      generation: prev.generation + 1,
    }
  }
  const prev = getPeerRemoteControl(next, peerId)
  next[peerId] = {
    requestedMouse: false,
    requestedKeyboard: false,
    mouse: grant.mouse,
    keyboard: grant.keyboard,
    generation: prev.generation + 1,
    grantId: binding?.grantId ?? prev.grantId,
    roomId: binding?.roomId ?? prev.roomId,
    presenterId: binding?.presenterId ?? prev.presenterId,
    controllerFingerprint: binding?.controllerFingerprint ?? prev.controllerFingerprint,
    linkId: binding?.linkId ?? prev.linkId,
  }
  return next
}

export const revokeRemoteControlState = (
  map: RemoteControlMap,
  peerId: string,
  _reason?: RemoteControlRevokeReason,
): RemoteControlMap => {
  const prev = map[peerId]
  if (!prev) return map
  return {
    ...map,
    [peerId]: {
      ...prev,
      requestedMouse: false,
      requestedKeyboard: false,
      mouse: false,
      keyboard: false,
      grantId: '',
      generation: prev.generation + 1,
    },
  }
}

export const revokeAllRemoteControlState = (map: RemoteControlMap): RemoteControlMap => {
  const next: RemoteControlMap = {}
  for (const [peerId, prev] of Object.entries(map)) {
    next[peerId] = {
      ...prev,
      requestedMouse: false,
      requestedKeyboard: false,
      mouse: false,
      keyboard: false,
      grantId: '',
      generation: prev.generation + 1,
    }
  }
  return next
}

export const dropPeerRemoteControl = (map: RemoteControlMap, peerId: string): RemoteControlMap => {
  if (!(peerId in map)) return map
  const next = { ...map }
  delete next[peerId]
  return next
}

export const peerHasMouseGrant = (map: RemoteControlMap, peerId: string): boolean =>
  Boolean(map[peerId]?.mouse)

export const peerHasKeyboardGrant = (map: RemoteControlMap, peerId: string): boolean =>
  Boolean(map[peerId]?.keyboard)

export const inputMatchesGrant = (
  map: RemoteControlMap,
  peerId: string,
  kind: 'mouse' | 'keyboard',
  generation: number,
  grantId?: string,
): boolean => {
  const state = map[peerId]
  if (!state) return false
  if (state.generation !== generation) return false
  if (grantId !== undefined && state.grantId !== grantId) return false
  return kind === 'mouse' ? state.mouse : state.keyboard
}

export const authorizeRemoteInput = (opts: {
  map: RemoteControlMap
  peerId: string
  kind: 'mouse' | 'keyboard'
  generation: number
  grantId: string
  roomId: string
  presenterId: string
  fingerprint: string
  linkId: string
  isPresenter: boolean
  member: boolean
  encrypted: boolean
  domain: string
}): boolean => {
  if (!opts.encrypted || opts.domain !== 'remote-input') return false
  if (!opts.isPresenter || !opts.member || !opts.roomId || !opts.grantId) return false
  const state = opts.map[opts.peerId]
  if (!state?.grantId || state.grantId !== opts.grantId) return false
  if (state.generation !== opts.generation) return false
  if (state.roomId !== opts.roomId || state.presenterId !== opts.presenterId) return false
  if (state.controllerFingerprint !== opts.fingerprint) return false
  if (state.linkId !== opts.linkId) return false
  if (opts.kind === 'mouse' && state.mouse) return true
  return opts.kind === 'keyboard' && state.keyboard
}

export const activeController = (
  map: RemoteControlMap,
): { peerId: string; state: PeerRemoteControlState } | null => {
  for (const [peerId, state] of Object.entries(map)) {
    if (state.mouse || state.keyboard) return { peerId, state }
  }
  return null
}

export type SeqTracker = Record<string, { motion: number; action: number }>

export const acceptSeq = (
  tracker: SeqTracker,
  peerId: string,
  channel: 'motion' | 'action',
  seq: number,
): { ok: boolean; next: SeqTracker } => {
  const prev = tracker[peerId] ?? { motion: 0, action: 0 }
  if (seq <= prev[channel]) return { ok: false, next: tracker }
  return {
    ok: true,
    next: {
      ...tracker,
      [peerId]: { ...prev, [channel]: seq },
    },
  }
}

/** Skip extra downs (OS repeat / capture duplicates) so the matching up is not delayed. */
export const takeRemoteKeyEdge = (
  pressed: Set<string>,
  action: 'down' | 'up',
  code: string,
): boolean => {
  if (action === 'down') {
    if (pressed.has(code)) return false
    pressed.add(code)
    return true
  }
  pressed.delete(code)
  return true
}
