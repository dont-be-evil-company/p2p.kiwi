import { ed25519 } from '@noble/curves/ed25519.js'
import { describe, expect, it } from 'vitest'
import { bytesToHex } from './constants'
import { RoomCrypto, type DeviceIdentity, type HandshakeAccept } from './roomCrypto'
import { ReplayCache, controlReplayKey } from './replay'
import { sframeDecrypt, sframeEncrypt } from './sframe'

const identity = (_label: string): DeviceIdentity => {
  const privateKey = ed25519.utils.randomSecretKey()
  const publicKey = ed25519.getPublicKey(privateKey)
  return {
    publicKey,
    privateKey,
    fingerprint: bytesToHex(publicKey).slice(0, 32),
  }
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const decode = (value: Uint8Array): string => new TextDecoder().decode(value)

const allowCommit = (
  coordinatorId: string,
  removals: string[] = [],
  adds: string[] = [],
): HandshakeAccept => ({
  coordinatorId,
  authorizedRemovals: new Set(removals),
  authorizedAdds: new Set(adds),
})

const welcomeOf = (coordinatorId: string, coordinator: DeviceIdentity) => ({
  kind: 'welcome' as const,
  welcome: {
    coordinatorPeerId: coordinatorId,
    coordinatorSignatureKey: coordinator.publicKey,
  },
})

describe('RoomCrypto MLS', () => {
  it('creates, joins, encrypts with domain separation, and rejects tampers', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    await alice.createRoom('room-1', 'alice', aliceId)
    expect(alice.phase).toBe('Established')
    expect(alice.encodeKeyPackage()).toBeNull()
    alice.rememberMember('bob', bobId.fingerprint)
    alice.pinDeviceKey('bob', bobId.publicKey)
    expect(alice.hasRemoteMembers()).toBe(false)
    await bob.prepareJoiner('room-1', 'bob', bobId)
    const kp = bob.encodeKeyPackage()
    expect(kp).toBeTruthy()
    const decoded = alice.decodeKeyPackage(kp!)
    expect(decoded).toBeTruthy()
    const bundle = await alice.addMember(decoded!, 'bob', bobId.fingerprint, bobId.publicKey)
    expect(bundle?.welcome).toBeTruthy()
    const joined = await bob.handleHandshakeMessage(bundle!.welcome!, welcomeOf('alice', aliceId))
    expect(joined.status).toBe('welcome')
    expect(bob.encodeKeyPackage()).toBeNull()
    expect(alice.epoch).toBe(bob.epoch)
    expect(alice.hasRemoteMembers()).toBe(true)
    expect(bob.hasRemoteMembers()).toBe(true)

    const chat = await alice.encryptApplication('chat', text('hello bob'))
    expect(decode(await bob.decryptApplication(chat))).toBe('hello bob')

    const cursor = await alice.encryptApplication('cursor', text('xy'))
    expect(cursor.domain).toBe('cursor')
    await expect(bob.decryptApplication({ ...cursor, domain: 'chat' })).rejects.toThrow()

    const tampered = { ...chat, ciphertext: chat.ciphertext.slice(0, -2) + 'aa' }
    await expect(bob.decryptApplication(tampered)).rejects.toThrow()

    const replayed = { ...chat, seq: chat.seq }
    await expect(bob.decryptApplication(replayed)).rejects.toThrow(/replay/)
  }, 30000)

  it('adds Charlie, removes him, and blocks post-epoch decrypt', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const charlieId = identity('charlie')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    const charlie = new RoomCrypto()
    await alice.createRoom('room-2', 'alice', aliceId)
    await bob.prepareJoiner('room-2', 'bob', bobId)
    alice.pinDeviceKey('bob', bobId.publicKey)
    const bobAdd = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      'bob-fp',
      bobId.publicKey,
    )
    await bob.handleHandshakeMessage(bobAdd!.welcome!, welcomeOf('alice', aliceId))

    await charlie.prepareJoiner('room-2', 'charlie', charlieId)
    alice.pinDeviceKey('charlie', charlieId.publicKey)
    const charlieAdd = await alice.addMember(
      alice.decodeKeyPackage(charlie.encodeKeyPackage()!)!,
      'charlie',
      'charlie-fp',
      charlieId.publicKey,
    )
    await charlie.handleHandshakeMessage(charlieAdd!.welcome!, welcomeOf('alice', aliceId))
    bob.pinDeviceKey('charlie', charlieId.publicKey)
    const committed = await bob.handleHandshakeMessage(charlieAdd!.commit, {
      kind: 'commit',
      accept: allowCommit('alice', [], ['charlie']),
    })
    expect(committed.status).toBe('commit')

    const before = await alice.encryptApplication('chat', text('three'))
    expect(decode(await charlie.decryptApplication(before))).toBe('three')

    const commit = await alice.removeMember('charlie')
    expect(commit).toBeTruthy()
    const epochBeforeUnauthorized = bob.epoch
    expect(
      (
        await bob.handleHandshakeMessage(commit!, {
          kind: 'commit',
          accept: allowCommit('alice'),
        })
      ).status,
    ).toBe('ignored')
    expect(bob.epoch).toBe(epochBeforeUnauthorized)
    expect(
      (
        await bob.handleHandshakeMessage(commit!, {
          kind: 'commit',
          accept: allowCommit('alice', ['charlie']),
        })
      ).status,
    ).toBe('commit')
    expect(alice.epoch).toBe(bob.epoch)
    expect(alice.epoch).not.toBe(before.epoch)

    const after = await alice.encryptApplication('chat', text('two'))
    expect(decode(await bob.decryptApplication(after))).toBe('two')
    await expect(charlie.decryptApplication(after)).rejects.toThrow()
    await expect(charlie.decryptApplication(before)).rejects.toThrow()
  }, 40000)

  it('exports matching video keys for screen and camera and matching keys for both members', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    await alice.createRoom('room-3', 'alice', aliceId)
    await bob.prepareJoiner('room-3', 'bob', bobId)
    const add = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      'fp',
      bobId.publicKey,
    )
    await bob.handleHandshakeMessage(add!.welcome!, welcomeOf('alice', aliceId))
    const screen = await alice.exportMediaKey({ sender: 'alice', kind: 'screen', streamId: 's1' })
    const camera = await alice.exportMediaKey({ sender: 'alice', kind: 'camera', streamId: 's1' })
    const audio = await alice.exportMediaKey({ sender: 'alice', kind: 'audio', streamId: 'a1' })
    const sameScreen = await alice.exportMediaKey({
      sender: 'alice',
      kind: 'screen',
      streamId: 's2',
    })
    const bobScreen = await bob.exportMediaKey({
      sender: 'alice',
      kind: 'screen',
      streamId: 'other',
    })
    expect(screen).toEqual(camera)
    expect(screen).not.toEqual(audio)
    expect(screen).toEqual(sameScreen)
    expect(screen).toEqual(bobScreen)
    const kid = alice.epoch & 0xff
    const frame = new Uint8Array([9, 8, 7, 6, 5])
    const sealed = await sframeEncrypt(frame, screen, kid, 1n)
    expect(await sframeDecrypt(sealed, () => bobScreen)).toEqual(frame)
    const cache = new ReplayCache()
    const key = controlReplayKey({ epoch: 1, sender: 'a', opId: 'kick:1', roomId: 'room-3' })
    expect(cache.remember(key)).toBe(true)
    expect(cache.remember(key)).toBe(false)
  }, 20000)

  it('rejects a second welcome, a foreign room, and a kind mismatch without changing state', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    await alice.createRoom('room-welcome', 'alice', aliceId)
    await bob.prepareJoiner('room-welcome', 'bob', bobId)
    const bundle = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      bobId.fingerprint,
      bobId.publicKey,
    )
    const kindMismatch = await bob.handleHandshakeMessage(bundle!.welcome!, {
      kind: 'commit',
      welcome: welcomeOf('alice', aliceId).welcome,
    })
    expect(kindMismatch.status).toBe('rejected')
    expect(bob.phase).toBe('AwaitingWelcome')
    expect(bob.encodeKeyPackage()).toBeTruthy()

    const joined = await bob.handleHandshakeMessage(bundle!.welcome!, welcomeOf('alice', aliceId))
    expect(joined.status).toBe('welcome')
    const epoch = bob.epoch
    const again = await bob.handleHandshakeMessage(bundle!.welcome!, welcomeOf('alice', aliceId))
    expect(again.status).toBe('rejected')
    expect(bob.epoch).toBe(epoch)
    expect(bob.phase).toBe('Established')

    const other = new RoomCrypto()
    await other.prepareJoiner('other-room', 'bob', identity('other'))
    const wrongRoom = await other.handleHandshakeMessage(
      bundle!.welcome!,
      welcomeOf('alice', aliceId),
    )
    expect(wrongRoom.status).toBe('rejected')
    expect(other.phase).toBe('AwaitingWelcome')
    expect(other.encodeKeyPackage()).toBeNull()

    const unexpected = new RoomCrypto()
    await unexpected.prepareJoiner('room-welcome', 'bob', bobId)
    const wrongCoordinator = await unexpected.handleHandshakeMessage(bundle!.welcome!, {
      kind: 'welcome',
      welcome: {
        coordinatorPeerId: 'mallory',
        coordinatorSignatureKey: identity('mallory').publicKey,
      },
    })
    expect(wrongCoordinator.status).toBe('rejected')
    expect(unexpected.phase).toBe('AwaitingWelcome')
    expect(unexpected.epoch).toBe(0)
  }, 40000)

  it('lets only one of two concurrent welcomes apply', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    await alice.createRoom('room-race', 'alice', aliceId)
    await bob.prepareJoiner('room-race', 'bob', bobId)
    const bundle = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      bobId.fingerprint,
      bobId.publicKey,
    )
    const [first, second] = await Promise.all([
      bob.handleHandshakeMessage(bundle!.welcome!, welcomeOf('alice', aliceId)),
      bob.handleHandshakeMessage(bundle!.welcome!, welcomeOf('alice', aliceId)),
    ])
    const applied = [first, second].filter((result) => result.status === 'welcome')
    expect(applied).toHaveLength(1)
    expect(bob.phase).toBe('Established')
  }, 30000)
})

describe('adversarial control', () => {
  it('drops rewritten sender ids and injected cursor ciphertext', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    await alice.createRoom('room-4', 'alice', aliceId)
    await bob.prepareJoiner('room-4', 'bob', bobId)
    const add = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      'fp',
      bobId.publicKey,
    )
    await bob.handleHandshakeMessage(add!.welcome!, welcomeOf('alice', aliceId))
    const msg = await alice.encryptApplication('cursor', text('{"x":1}'))
    await expect(bob.decryptApplication({ ...msg, sender: 'mallory' })).rejects.toThrow()
    const injected = await alice.encryptApplication('cursor', text('{"x":0}'))
    injected.sender = 'mallory'
    await expect(bob.decryptApplication(injected)).rejects.toThrow()
  }, 30000)

  it('rejects a member who seals or relabels a message as someone else', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const charlieId = identity('charlie')
    const alice = new RoomCrypto()
    const bob = new RoomCrypto()
    const charlie = new RoomCrypto()
    await alice.createRoom('room-5', 'alice', aliceId)
    await bob.prepareJoiner('room-5', 'bob', bobId)
    const bobAdd = await alice.addMember(
      alice.decodeKeyPackage(bob.encodeKeyPackage()!)!,
      'bob',
      'bob-fp',
      bobId.publicKey,
    )
    await bob.handleHandshakeMessage(bobAdd!.welcome!, welcomeOf('alice', aliceId))
    await charlie.prepareJoiner('room-5', 'charlie', charlieId)
    const charliePackage = charlie.encodeKeyPackage()
    expect(
      await alice.addMember(
        alice.decodeKeyPackage(charliePackage!)!,
        'alice',
        'charlie-fp',
        charlieId.publicKey,
      ),
    ).toBeNull()
    expect(alice.leafOf('charlie')).toBeUndefined()
    const charlieAdd = await alice.addMember(
      alice.decodeKeyPackage(charliePackage!)!,
      'charlie',
      'charlie-fp',
      charlieId.publicKey,
    )
    expect(charlieAdd?.commit).toBeTruthy()
    await charlie.handleHandshakeMessage(charlieAdd!.welcome!, welcomeOf('alice', aliceId))
    bob.pinDeviceKey('charlie', charlieId.publicKey)
    await bob.handleHandshakeMessage(charlieAdd!.commit, {
      kind: 'commit',
      accept: allowCommit('alice', [], ['charlie']),
    })

    const fromCharlie = await charlie.encryptApplication('control', text('grant-me'))
    expect(fromCharlie.sender).toBe('charlie')
    const forgedSig = fromCharlie.sig.startsWith('A')
      ? `B${fromCharlie.sig.slice(1)}`
      : `A${fromCharlie.sig.slice(1)}`
    await expect(bob.decryptApplication({ ...fromCharlie, sig: forgedSig })).rejects.toThrow(
      /signature/,
    )
    await expect(bob.decryptApplication({ ...fromCharlie, sig: '' })).rejects.toThrow(/signature/)
    await expect(bob.decryptApplication({ ...fromCharlie, sender: 'alice' })).rejects.toThrow(
      /signature|sender/,
    )
    expect(decode(await bob.decryptApplication(fromCharlie))).toBe('grant-me')
    expect(decode(await alice.decryptApplication(fromCharlie))).toBe('grant-me')
  }, 40000)

  it('refuses to add a key package whose device key does not match', async () => {
    const aliceId = identity('alice')
    const bobId = identity('bob')
    const alice = new RoomCrypto()
    await alice.createRoom('room-device', 'alice', aliceId)
    const bob = new RoomCrypto()
    await bob.prepareJoiner('room-device', 'bob', bobId)
    const decoded = alice.decodeKeyPackage(bob.encodeKeyPackage()!)!
    expect(await alice.addMember(decoded, 'bob', 'fp', identity('other').publicKey)).toBeNull()
    expect(alice.leafOf('bob')).toBeUndefined()
  }, 20000)
})
