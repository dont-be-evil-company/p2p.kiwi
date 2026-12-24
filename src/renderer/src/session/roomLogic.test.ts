import { describe, expect, it } from 'vitest'
import {
  answersMatchOffer,
  authorizeControl,
  canStartKick,
  canStartVote,
  castVote,
  displayCaptureReady,
  electCoordinator,
  nextCoordinator,
  pickRemoteCameraAndDisplay,
  routeMeshSignal,
  sessionEndedReasonAfterDeparture,
  startVote,
  uniquePeersById,
  voteOutcome,
  type ControlAuthContext,
} from './roomLogic'
import { VOTE_COOLDOWN_MS, VOTE_TIMEOUT_MS, truncateChatText } from './constants'

describe('vote', () => {
  it('approves when every other peer votes yes', () => {
    const vote = startVote({
      voteId: 'v1',
      candidateId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b', 'c'],
    })
    const afterB = castVote(vote, 'b', true)
    expect(voteOutcome(afterB, 1)).toBe('pending')
    const afterC = castVote(afterB, 'c', true)
    expect(voteOutcome(afterC, 1)).toBe('approved')
  })

  it('rejects on any no, timeout, or duplicate ignore', () => {
    const vote = startVote({
      voteId: 'v1',
      candidateId: 'a',
      now: 0,
      timeoutMs: 1000,
      peerIds: ['a', 'b'],
    })
    expect(voteOutcome(vote, 1000)).toBe('rejected')
    const denied = castVote(vote, 'b', false)
    expect(voteOutcome(denied, 1)).toBe('rejected')
    expect(castVote(denied, 'b', true)).toEqual(denied)
  })

  it('auto-approves when the candidate is alone', () => {
    const vote = startVote({
      voteId: 'v1',
      candidateId: 'a',
      now: 0,
      timeoutMs: 1000,
      peerIds: ['a'],
    })
    expect(voteOutcome(vote, 0)).toBe('approved')
  })

  it('blocks a new vote while one is active or cooling down', () => {
    const vote = startVote({
      voteId: 'v1',
      candidateId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b'],
    })
    expect(
      canStartVote({
        now: 1,
        cooldownUntil: 0,
        activeVote: vote,
        requesterId: 'b',
        presenterId: 'a',
      }),
    ).toBe(false)
    expect(
      canStartVote({
        now: 10,
        cooldownUntil: 10 + VOTE_COOLDOWN_MS,
        activeVote: null,
        requesterId: 'b',
        presenterId: 'a',
      }),
    ).toBe(false)
    expect(
      canStartVote({
        now: 1,
        cooldownUntil: 0,
        activeVote: null,
        requesterId: 'a',
        presenterId: 'a',
      }),
    ).toBe(false)
    expect(
      canStartVote({
        now: 1,
        cooldownUntil: 0,
        activeVote: null,
        requesterId: 'b',
        presenterId: 'a',
      }),
    ).toBe(true)
  })

  it('excludes the kick target from required voters', () => {
    const vote = startVote({
      voteId: 'k1',
      kind: 'kick',
      candidateId: 'c',
      requesterId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b', 'c'],
    })
    expect(vote.requiredVoterIds).toEqual(['a', 'b'])
    expect(voteOutcome(vote, 1)).toBe('pending')
    const afterRequester = castVote(vote, 'a', true)
    expect(voteOutcome(afterRequester, 1)).toBe('pending')
    const afterAll = castVote(afterRequester, 'b', true)
    expect(voteOutcome(afterAll, 1)).toBe('approved')
    expect(castVote(afterAll, 'c', false)).toEqual(afterAll)
  })

  it('requires every peer except the recorder to approve a recording', () => {
    const vote = startVote({
      voteId: 'r1',
      kind: 'record',
      candidateId: 'a',
      requesterId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b', 'c'],
    })
    expect(vote.requiredVoterIds).toEqual(['b', 'c'])
    expect(voteOutcome(vote, 1)).toBe('pending')
    const afterB = castVote(vote, 'b', true)
    expect(voteOutcome(afterB, 1)).toBe('pending')
    expect(voteOutcome(castVote(afterB, 'c', false), 1)).toBe('rejected')
    expect(voteOutcome(castVote(afterB, 'c', true), 1)).toBe('approved')
    const alone = startVote({
      voteId: 'r2',
      kind: 'record',
      candidateId: 'a',
      requesterId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a'],
    })
    expect(alone.requiredVoterIds).toEqual([])
    expect(voteOutcome(alone, 1)).toBe('approved')
  })

  it('approves a two-person kick once the requester votes yes', () => {
    const vote = startVote({
      voteId: 'k2',
      kind: 'kick',
      candidateId: 'b',
      requesterId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b'],
    })
    expect(vote.requiredVoterIds).toEqual(['a'])
    expect(voteOutcome(castVote(vote, 'a', true), 1)).toBe('approved')
  })

  it('blocks a kick of self, missing peers, or while another vote is active', () => {
    const vote = startVote({
      voteId: 'v1',
      candidateId: 'a',
      now: 0,
      timeoutMs: VOTE_TIMEOUT_MS,
      peerIds: ['a', 'b'],
    })
    expect(
      canStartKick({
        now: 1,
        cooldownUntil: 0,
        activeVote: null,
        requesterId: 'a',
        targetId: 'b',
        peerIds: ['a', 'b'],
      }),
    ).toBe(true)
    expect(
      canStartKick({
        now: 1,
        cooldownUntil: 0,
        activeVote: vote,
        requesterId: 'a',
        targetId: 'b',
        peerIds: ['a', 'b'],
      }),
    ).toBe(false)
    expect(
      canStartKick({
        now: 1,
        cooldownUntil: 0,
        activeVote: null,
        requesterId: 'a',
        targetId: 'a',
        peerIds: ['a', 'b'],
      }),
    ).toBe(false)
    expect(
      canStartKick({
        now: 1,
        cooldownUntil: 0,
        activeVote: null,
        requesterId: 'a',
        targetId: 'c',
        peerIds: ['a', 'b'],
      }),
    ).toBe(false)
  })
})

describe('election', () => {
  it('elects the smallest peer id', () => {
    expect(electCoordinator(['c', 'a', 'b'])).toBe('a')
    expect(electCoordinator([])).toBeNull()
  })

  it('prefers an explicit handoff when that peer remains', () => {
    expect(
      nextCoordinator({
        remainingPeerIds: ['a', 'b'],
        handoffId: 'b',
      }),
    ).toBe('b')
    expect(
      nextCoordinator({
        remainingPeerIds: ['a'],
        handoffId: 'gone',
      }),
    ).toBe('a')
  })
})

describe('session ended reason', () => {
  it('uses host-ended when the coordinator broadcast it', () => {
    expect(
      sessionEndedReasonAfterDeparture({
        sessionEndedBroadcast: true,
        remainingRemoteCount: 2,
      }),
    ).toBe('host-ended')
  })

  it('uses everyone-left when no remotes remain', () => {
    expect(
      sessionEndedReasonAfterDeparture({
        sessionEndedBroadcast: false,
        remainingRemoteCount: 0,
      }),
    ).toBe('everyone-left')
  })

  it('does not end the session when a handshake never established', () => {
    expect(
      sessionEndedReasonAfterDeparture({
        sessionEndedBroadcast: false,
        remainingRemoteCount: 0,
        wasEstablished: false,
      }),
    ).toBeNull()
  })

  it('keeps the room up when peers remain', () => {
    expect(
      sessionEndedReasonAfterDeparture({
        sessionEndedBroadcast: false,
        remainingRemoteCount: 1,
      }),
    ).toBeNull()
  })
})

describe('mesh routing', () => {
  it('delivers to self, forwards from coordinator, and drops otherwise', () => {
    expect(
      routeMeshSignal({
        localPeerId: 'b',
        coordinatorId: 'a',
        from: 'c',
        to: 'b',
        connectedPeerIds: ['a'],
      }),
    ).toBe('deliver-local')
    expect(
      routeMeshSignal({
        localPeerId: 'a',
        coordinatorId: 'a',
        from: 'c',
        to: 'b',
        connectedPeerIds: ['b', 'c'],
      }),
    ).toBe('forward')
    expect(
      routeMeshSignal({
        localPeerId: 'a',
        coordinatorId: 'a',
        from: 'c',
        to: 'b',
        connectedPeerIds: ['c'],
      }),
    ).toBe('drop')
    expect(
      routeMeshSignal({
        localPeerId: 'b',
        coordinatorId: 'a',
        from: 'c',
        to: 'c',
        connectedPeerIds: ['a'],
      }),
    ).toBe('drop')
  })
})

describe('sdp origin matching', () => {
  it('matches offer and answer session ids', () => {
    const offer = 'v=0\r\no=- 123 2 IN IP4 0.0.0.0\r\n'
    const answer = 'v=0\r\no=- 123 3 IN IP4 0.0.0.0\r\n'
    expect(answersMatchOffer(offer, answer)).toBe(true)
    expect(answersMatchOffer(offer, 'v=0\r\no=- 999 3 IN IP4 0.0.0.0\r\n')).toBe(false)
  })
})

describe('chat text', () => {
  it('truncates oversize text', () => {
    expect(truncateChatText('hello')).toBe('hello')
    expect(truncateChatText('x'.repeat(2001)).length).toBe(2000)
  })
})

describe('uniquePeersById', () => {
  it('keeps the first entry for a repeated id', () => {
    expect(
      uniquePeersById([
        { id: 'host', username: 'Kiwi' },
        { id: 'guest', username: 'Joiner' },
        { id: 'host', username: 'Kiwi-dup' },
      ]),
    ).toEqual([
      { id: 'host', username: 'Kiwi' },
      { id: 'guest', username: 'Joiner' },
    ])
  })
})

describe('displayCaptureReady', () => {
  it('treats an ended track as not ready', () => {
    expect(displayCaptureReady({ readyState: 'ended' })).toBe(false)
  })

  it('waits while the track is muted', () => {
    expect(displayCaptureReady({ muted: true, readyState: 'live' })).toBe(false)
  })

  it('requires a positive width when settings report one', () => {
    expect(
      displayCaptureReady({
        readyState: 'live',
        muted: false,
        getSettings: () => ({ width: 0 }),
      }),
    ).toBe(false)
    expect(
      displayCaptureReady({
        readyState: 'live',
        muted: false,
        getSettings: () => ({ width: 1280 }),
      }),
    ).toBe(true)
  })

  it('treats a track without mute or settings as ready', () => {
    expect(displayCaptureReady({})).toBe(true)
  })
})

describe('pickRemoteCameraAndDisplay', () => {
  it('uses the announced stream id when it is present', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['display', 'camera'],
        camera: { enabled: true, streamId: 'camera' },
        isPresenter: true,
      }),
    ).toEqual({ cameraStreamId: 'camera', displayStreamId: 'display' })
  })

  it('treats a non-presenter video as the camera when ids do not match', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['recv-1'],
        camera: { enabled: true, streamId: 'sender-id' },
        isPresenter: false,
      }),
    ).toEqual({ cameraStreamId: 'recv-1', displayStreamId: null })
  })

  it('picks the non-display video as camera for a presenter', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['screen', 'webcam'],
        camera: { enabled: true, streamId: 'missing' },
        isPresenter: true,
        existingDisplayStreamId: 'screen',
      }),
    ).toEqual({ cameraStreamId: 'webcam', displayStreamId: 'screen' })
  })

  it('does not treat a disabled non-presenter camera stream as display', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['recv-1'],
        camera: { enabled: false, streamId: '' },
        isPresenter: false,
      }),
    ).toEqual({ cameraStreamId: null, displayStreamId: null })
  })

  it('keeps only the presenter screen stream when the camera is off', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['screen', 'webcam'],
        camera: { enabled: false, streamId: 'webcam' },
        isPresenter: true,
        existingDisplayStreamId: 'screen',
      }),
    ).toEqual({ cameraStreamId: null, displayStreamId: 'screen' })
  })

  it('keeps the presenter screen when camera-off omits the camera stream id', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['screen', 'webcam'],
        camera: { enabled: false, streamId: '' },
        isPresenter: true,
        existingDisplayStreamId: 'screen',
        previousCameraStreamId: 'webcam',
      }),
    ).toEqual({ cameraStreamId: null, displayStreamId: 'screen' })
  })

  it('does not keep a presenter camera stream as display after the camera turns off', () => {
    expect(
      pickRemoteCameraAndDisplay({
        streamIds: ['webcam'],
        camera: { enabled: false, streamId: '' },
        isPresenter: true,
        existingDisplayStreamId: 'webcam',
        previousCameraStreamId: 'webcam',
      }),
    ).toEqual({ cameraStreamId: null, displayStreamId: null })
  })
})

describe('authorizeControl', () => {
  it('accepts board-attach only from the coordinator', () => {
    const ctx = {
      sender: 'alice',
      presenterId: 'alice',
      coordinatorId: 'alice',
      memberIds: ['alice', 'bob'],
      activeVote: null,
      now: 1_000,
      cooldownUntil: 0,
      acceptedPresenterId: null,
    }
    expect(
      authorizeControl(
        { t: 'board-attach', v: 1, boardId: 'boardtestid01', title: 'Session' },
        ctx,
      ),
    ).toBe('accept')
    expect(
      authorizeControl(
        { t: 'board-attach', v: 1, boardId: 'boardtestid01', title: 'Session' },
        { ...ctx, sender: 'bob' },
      ),
    ).toBe('reject')
  })

  const base = (
    sender: string,
    overrides: Partial<ControlAuthContext> = {},
  ): ControlAuthContext => ({
    sender,
    presenterId: 'alice',
    coordinatorId: 'alice',
    memberIds: ['alice', 'bob', 'charlie'],
    activeVote: null,
    now: 1_000,
    cooldownUntil: 0,
    acceptedPresenterId: null,
    ...overrides,
  })

  it('rejects a grant, a peer-left, and a session end that are not from the role that owns them', () => {
    expect(
      authorizeControl(
        {
          t: 'remote-control-grant',
          v: 1,
          peerId: 'charlie',
          mouse: true,
          keyboard: true,
          generation: 1,
          grantId: 'g1',
          roomId: 'room',
          presenterId: 'alice',
          controllerFingerprint: 'fp',
          linkId: 'link',
        },
        base('charlie'),
      ),
    ).toBe('reject')
    expect(authorizeControl({ t: 'peer-left', v: 1, peerId: 'bob' }, base('charlie'))).toBe(
      'reject',
    )
    expect(
      authorizeControl({ t: 'session-ended', v: 1, byPeerId: 'charlie' }, base('charlie')),
    ).toBe('reject')
    expect(
      authorizeControl(
        { t: 'vote-cast', v: 1, voteId: 'v1', peerId: 'bob', approve: true },
        base('charlie', {
          activeVote: startVote({
            voteId: 'v1',
            kind: 'kick',
            candidateId: 'bob',
            requesterId: 'charlie',
            now: 0,
            timeoutMs: 10_000,
            peerIds: ['alice', 'bob', 'charlie'],
          }),
        }),
      ),
    ).toBe('reject')
  })

  it('rejects a kick result that the local vote has not approved', () => {
    const vote = castVote(
      startVote({
        voteId: 'v1',
        kind: 'kick',
        candidateId: 'bob',
        requesterId: 'charlie',
        now: 0,
        timeoutMs: 10_000,
        peerIds: ['alice', 'bob', 'charlie'],
      }),
      'charlie',
      true,
    )
    expect(
      authorizeControl(
        {
          t: 'vote-result',
          v: 1,
          voteId: 'v1',
          approved: true,
          presenterId: 'alice',
          kind: 'kick',
          removedPeerId: 'bob',
        },
        base('charlie', { activeVote: vote }),
      ),
    ).toBe('defer')
    expect(
      authorizeControl(
        {
          t: 'vote-result',
          v: 1,
          voteId: 'v1',
          approved: true,
          presenterId: 'alice',
          kind: 'kick',
          removedPeerId: 'bob',
        },
        base('alice', { activeVote: vote }),
      ),
    ).toBe('reject')
  })

  it('accepts a presenter grant, a passing kick, and a coordinator session end', () => {
    expect(
      authorizeControl(
        {
          t: 'remote-control-grant',
          v: 1,
          peerId: 'charlie',
          mouse: false,
          keyboard: true,
          generation: 2,
          grantId: 'g1',
          roomId: 'room',
          presenterId: 'alice',
          controllerFingerprint: 'fp',
          linkId: 'link',
        },
        base('alice'),
      ),
    ).toBe('accept')
    const started = startVote({
      voteId: 'v1',
      kind: 'kick',
      candidateId: 'bob',
      requesterId: 'charlie',
      now: 0,
      timeoutMs: 10_000,
      peerIds: ['alice', 'bob', 'charlie'],
    })
    const vote = castVote(castVote(started, 'charlie', true), 'alice', true)
    expect(voteOutcome(vote, 1_000)).toBe('approved')
    expect(
      authorizeControl(
        {
          t: 'vote-result',
          v: 1,
          voteId: 'v1',
          approved: true,
          presenterId: 'alice',
          kind: 'kick',
          removedPeerId: 'bob',
        },
        base('charlie', { activeVote: vote }),
      ),
    ).toBe('accept')
    expect(authorizeControl({ t: 'session-ended', v: 1, byPeerId: 'alice' }, base('alice'))).toBe(
      'accept',
    )
    expect(authorizeControl({ t: 'peer-left', v: 1, peerId: 'charlie' }, base('charlie'))).toBe(
      'accept',
    )
  })
})
