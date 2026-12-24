import type { ControlMessage, VoteKind } from './controlProtocol'

export type { VoteKind }

export type VoteState = {
  voteId: string
  kind: VoteKind
  candidateId: string
  requesterId: string
  expiresAt: number
  requiredVoterIds: string[]
  votes: Record<string, boolean>
}

export type VoteOutcome = 'pending' | 'approved' | 'rejected'

export type SessionEndedReason = 'host-ended' | 'everyone-left' | 'removed'

export type MeshRoute = 'deliver-local' | 'forward' | 'drop'

export const sdpOriginSessionId = (sdp?: string | null): string | null => {
  if (!sdp) return null
  const line = sdp.split(/\r?\n/).find((entry) => entry.startsWith('o='))
  if (!line) return null
  return line.slice(2).trim().split(/\s+/)[1] ?? null
}

export const answersMatchOffer = (offerSdp?: string | null, answerSdp?: string | null): boolean => {
  const offerId = sdpOriginSessionId(offerSdp)
  const answerId = sdpOriginSessionId(answerSdp)
  return Boolean(offerId && answerId && offerId === answerId)
}

export const startVote = (params: {
  voteId: string
  kind?: VoteKind
  candidateId: string
  requesterId?: string
  now: number
  timeoutMs: number
  peerIds: string[]
}): VoteState => ({
  voteId: params.voteId,
  kind: params.kind ?? 'presenter',
  candidateId: params.candidateId,
  requesterId: params.requesterId ?? params.candidateId,
  expiresAt: params.now + params.timeoutMs,
  requiredVoterIds: params.peerIds.filter((id) => id !== params.candidateId),
  votes: {},
})

export const resumeVote = (params: {
  voteId: string
  kind?: VoteKind
  candidateId: string
  requesterId?: string
  expiresAt: number
  peerIds: string[]
}): VoteState => ({
  voteId: params.voteId,
  kind: params.kind ?? 'presenter',
  candidateId: params.candidateId,
  requesterId: params.requesterId ?? params.candidateId,
  expiresAt: params.expiresAt,
  requiredVoterIds: params.peerIds.filter((id) => id !== params.candidateId),
  votes: {},
})

export const canStartVote = (params: {
  now: number
  cooldownUntil: number
  activeVote: VoteState | null
  requesterId: string
  presenterId: string
}): boolean => {
  if (params.requesterId === params.presenterId) return false
  if (params.activeVote) return false
  if (params.now < params.cooldownUntil) return false
  return true
}

export const canStartKick = (params: {
  now: number
  cooldownUntil: number
  activeVote: VoteState | null
  requesterId: string
  targetId: string
  peerIds: string[]
}): boolean => {
  if (params.activeVote) return false
  if (params.now < params.cooldownUntil) return false
  if (params.requesterId === params.targetId) return false
  if (!params.peerIds.includes(params.targetId)) return false
  if (!params.peerIds.includes(params.requesterId)) return false
  return params.peerIds.length >= 2
}

export const castVote = (vote: VoteState, peerId: string, approve: boolean): VoteState => {
  if (vote.votes[peerId] !== undefined) return vote
  if (!vote.requiredVoterIds.includes(peerId)) return vote
  return {
    ...vote,
    votes: {
      ...vote.votes,
      [peerId]: approve,
    },
  }
}

export const voteOutcome = (vote: VoteState, now: number): VoteOutcome => {
  if (vote.requiredVoterIds.some((id) => vote.votes[id] === false)) return 'rejected'
  const allYes =
    vote.requiredVoterIds.length === 0 ||
    vote.requiredVoterIds.every((id) => vote.votes[id] === true)
  if (allYes) return 'approved'
  if (now >= vote.expiresAt) return 'rejected'
  return 'pending'
}

export const electCoordinator = (peerIds: string[]): string | null => {
  if (peerIds.length === 0) return null
  return [...peerIds].sort()[0]
}

export const nextCoordinator = (params: {
  remainingPeerIds: string[]
  handoffId?: string | null
}): string | null => {
  if (params.handoffId && params.remainingPeerIds.includes(params.handoffId)) {
    return params.handoffId
  }
  return electCoordinator(params.remainingPeerIds)
}

export const sessionEndedReasonAfterDeparture = (params: {
  sessionEndedBroadcast: boolean
  remainingRemoteCount: number
  wasEstablished?: boolean
}): SessionEndedReason | null => {
  if (params.sessionEndedBroadcast) return 'host-ended'
  if (params.wasEstablished === false) return null
  if (params.remainingRemoteCount <= 0) return 'everyone-left'
  return null
}

export const uniquePeersById = <T extends { id: string }>(peers: T[]): T[] => {
  const seen = new Set<string>()
  const unique: T[] = []
  for (const peer of peers) {
    if (seen.has(peer.id)) continue
    seen.add(peer.id)
    unique.push(peer)
  }
  return unique
}

export const pickRemoteCameraAndDisplay = (params: {
  streamIds: string[]
  camera?: { enabled: boolean; streamId: string } | null
  isPresenter: boolean
  existingDisplayStreamId?: string | null
  previousCameraStreamId?: string | null
}): { cameraStreamId: string | null; displayStreamId: string | null } => {
  const { streamIds, camera, isPresenter, existingDisplayStreamId, previousCameraStreamId } = params
  let cameraStreamId: string | null = null
  if (camera?.enabled) {
    if (camera.streamId && streamIds.includes(camera.streamId)) {
      cameraStreamId = camera.streamId
    } else if (!isPresenter) {
      cameraStreamId = streamIds[0] ?? null
    } else if (existingDisplayStreamId) {
      cameraStreamId = streamIds.find((id) => id !== existingDisplayStreamId) ?? null
    } else if (streamIds.length > 1) {
      cameraStreamId = streamIds.at(-1) ?? null
    }
  }
  let displayStreamId: string | null = null
  if (camera && !camera.enabled) {
    if (isPresenter) {
      const knownCameraIds = new Set(
        [camera.streamId, previousCameraStreamId].filter((id): id is string => Boolean(id)),
      )
      const displayCandidates = streamIds.filter((id) => !knownCameraIds.has(id))
      if (existingDisplayStreamId && displayCandidates.includes(existingDisplayStreamId)) {
        displayStreamId = existingDisplayStreamId
      } else if (displayCandidates.length === 1) {
        displayStreamId = displayCandidates[0] ?? null
      }
    }
  } else {
    displayStreamId =
      streamIds.find((id) => id !== cameraStreamId) ??
      (isPresenter && !cameraStreamId ? (streamIds[0] ?? null) : null)
  }
  return { cameraStreamId, displayStreamId }
}

export type DisplayCaptureTrack = {
  muted?: boolean
  readyState?: string
  getSettings?: () => { width?: number }
}

export const displayCaptureReady = (track: DisplayCaptureTrack): boolean => {
  if (track.readyState === 'ended') return false
  if (track.muted) return false
  const width = track.getSettings?.().width
  if (typeof width === 'number') return width > 0
  return true
}

export type ControlAuthDecision = 'accept' | 'reject' | 'defer'

export type ControlAuthContext = {
  sender: string
  presenterId: string
  coordinatorId: string
  memberIds: readonly string[]
  activeVote: VoteState | null
  now: number
  cooldownUntil: number
  acceptedPresenterId: string | null
}

const memberIncluded = (ids: readonly string[], peerId: string): boolean => ids.includes(peerId)

export const authorizeControl = (
  msg: ControlMessage,
  ctx: ControlAuthContext,
): ControlAuthDecision => {
  switch (msg.t) {
    case 'chat':
      return msg.from === ctx.sender ? 'accept' : 'reject'
    case 'cursor':
      return msg.id === ctx.sender ? 'accept' : 'reject'
    case 'cursor-ping':
      return msg.cursorId === ctx.sender ? 'accept' : 'reject'
    case 'camera-state':
      return msg.peerId === ctx.sender ? 'accept' : 'reject'
    case 'display-state':
      return msg.peerId === ctx.sender && ctx.sender === ctx.presenterId ? 'accept' : 'reject'
    case 'board-attach':
      return ctx.sender === ctx.coordinatorId ? 'accept' : 'reject'
    case 'peer-left':
      return msg.peerId === ctx.sender ? 'accept' : 'reject'
    case 'remote-control-request':
      return msg.peerId === ctx.sender && ctx.sender !== ctx.presenterId ? 'accept' : 'reject'
    case 'remote-control-grant':
      if (ctx.sender !== ctx.presenterId) return 'reject'
      if (!msg.peerId || msg.peerId === ctx.sender) return 'reject'
      if (!memberIncluded(ctx.memberIds, msg.peerId)) return 'reject'
      if (!msg.mouse && !msg.keyboard) return 'reject'
      if (!msg.grantId || msg.roomId.length === 0) return 'reject'
      return 'accept'
    case 'remote-control-status':
      if (ctx.sender !== ctx.presenterId) return 'reject'
      if (!msg.peerId || msg.peerId === ctx.sender) return 'reject'
      return 'accept'
    case 'remote-control-revoke':
      if (ctx.sender === ctx.presenterId || msg.peerId === ctx.sender) return 'accept'
      return 'reject'
    case 'session-ended':
      return ctx.sender === ctx.coordinatorId && msg.byPeerId === ctx.sender ? 'accept' : 'reject'
    case 'coordinator-handoff':
      if (ctx.sender !== ctx.coordinatorId) return 'reject'
      if (!memberIncluded(ctx.memberIds, msg.coordinatorId)) return 'reject'
      return 'accept'
    case 'vote-cast':
      return authorizeVoteCast(msg, ctx)
    case 'vote-start':
      return authorizeVoteStart(msg, ctx)
    case 'vote-result':
      return authorizeVoteResult(msg, ctx)
    case 'presenter-changed':
      return authorizePresenterChanged(msg.presenterId, ctx)
    default:
      return 'reject'
  }
}

const authorizeVoteStart = (
  msg: Extract<ControlMessage, { t: 'vote-start' }>,
  ctx: ControlAuthContext,
): ControlAuthDecision => {
  const requesterId = msg.requesterId ?? msg.candidateId
  if (requesterId !== ctx.sender || !memberIncluded(ctx.memberIds, ctx.sender)) return 'reject'
  const kind = msg.kind ?? 'presenter'
  if (kind === 'presenter') {
    if (msg.candidateId !== ctx.sender) return 'reject'
    return canStartVote({
      now: ctx.now,
      cooldownUntil: ctx.cooldownUntil,
      activeVote: ctx.activeVote,
      requesterId,
      presenterId: ctx.presenterId,
    })
      ? 'accept'
      : 'reject'
  }
  if (kind === 'kick') {
    return canStartKick({
      now: ctx.now,
      cooldownUntil: ctx.cooldownUntil,
      activeVote: ctx.activeVote,
      requesterId,
      targetId: msg.candidateId,
      peerIds: [...ctx.memberIds],
    })
      ? 'accept'
      : 'reject'
  }
  if (kind === 'record') {
    if (msg.candidateId !== ctx.sender || ctx.activeVote || ctx.now < ctx.cooldownUntil) {
      return 'reject'
    }
    return 'accept'
  }
  return 'reject'
}

const authorizeVoteCast = (
  msg: Extract<ControlMessage, { t: 'vote-cast' }>,
  ctx: ControlAuthContext,
): ControlAuthDecision => {
  const vote = ctx.activeVote
  if (!vote || vote.voteId !== msg.voteId) return 'reject'
  if (msg.peerId !== ctx.sender) return 'reject'
  if (!vote.requiredVoterIds.includes(ctx.sender)) return 'reject'
  return 'accept'
}

const authorizeVoteResult = (
  msg: Extract<ControlMessage, { t: 'vote-result' }>,
  ctx: ControlAuthContext,
): ControlAuthDecision => {
  const vote = ctx.activeVote
  if (!vote || vote.voteId !== msg.voteId || ctx.sender !== vote.requesterId) return 'reject'
  const kind = msg.kind ?? 'presenter'
  if (kind !== vote.kind) return 'reject'
  const outcome = voteOutcome(vote, ctx.now)
  if (outcome === 'pending') return 'defer'
  if (msg.approved !== (outcome === 'approved')) return 'reject'
  if (kind === 'kick') {
    if (outcome === 'approved' && msg.removedPeerId !== vote.candidateId) return 'reject'
    return 'accept'
  }
  if (kind === 'presenter') {
    if (outcome === 'approved' && msg.presenterId !== vote.candidateId) return 'reject'
    if (outcome !== 'approved' && msg.presenterId !== ctx.presenterId) return 'reject'
    return 'accept'
  }
  if (msg.presenterId !== ctx.presenterId) return 'reject'
  return 'accept'
}

const authorizePresenterChanged = (
  presenterId: string,
  ctx: ControlAuthContext,
): ControlAuthDecision => {
  if (presenterId !== ctx.sender) return 'reject'
  if (ctx.acceptedPresenterId === presenterId) return 'accept'
  const vote = ctx.activeVote
  if (!vote || vote.kind !== 'presenter' || vote.candidateId !== presenterId) return 'reject'
  const outcome = voteOutcome(vote, ctx.now)
  if (outcome === 'approved') return 'accept'
  if (outcome === 'pending') return 'defer'
  return 'reject'
}

export const routeMeshSignal = (params: {
  localPeerId: string
  coordinatorId: string
  to: string
  from: string
  connectedPeerIds: string[]
}): MeshRoute => {
  if (params.to === params.from) return 'drop'
  if (params.to === params.localPeerId) return 'deliver-local'
  if (
    params.localPeerId === params.coordinatorId &&
    params.connectedPeerIds.includes(params.to) &&
    params.to !== params.localPeerId
  ) {
    return 'forward'
  }
  return 'drop'
}
