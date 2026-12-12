import {
  contentTypes,
  createCommit,
  createGroup,
  decode,
  defaultCapabilities,
  defaultCredentialTypes,
  defaultLifetime,
  defaultProposalTypes,
  encode,
  generateKeyPackageWithKey,
  getCiphersuiteImpl,
  isDefaultCredential,
  isDefaultProposal,
  joinGroup,
  mlsExporter,
  mlsMessageDecoder,
  mlsMessageEncoder,
  nobleCryptoProvider,
  nodeTypes,
  processPublicMessage,
  proposalOrRefTypes,
  protocolVersions,
  senderTypes,
  wireformats,
  zeroOutUint8Array,
  type AuthenticationService,
  type ClientState,
  type CiphersuiteImpl,
  type FramedContent,
  type KeyPackage,
  type MlsContext,
  type MlsMessage,
  type PrivateKeyPackage,
  type Welcome,
} from 'ts-mls'
import { decryptAead, deriveAesKey, encodeAad, encryptAead } from './aead'
import { bytesEqual } from './bytes'
import {
  bytesToHex,
  CIPHERSUITE,
  CRYPTO_PROTOCOL_VERSION,
  exporterLabel,
  fromBase64Url,
  toBase64Url,
  type AppDomain,
} from './constants'
import { mlsKindMatchesWire, type MlsFrameKind } from './mlsWire'
import { ReplayCache, controlReplayKey } from './replay'

export type DeviceIdentity = {
  publicKey: Uint8Array
  privateKey: Uint8Array
  fingerprint: string
}

export type VerificationInfo = {
  roomId: string
  epoch: number
  fingerprint: string
  members: Array<{ peerId: string; fingerprint: string }>
  securityCode: string
}

export type EncryptedApplication = {
  epoch: number
  sender: string
  domain: AppDomain
  seq: number
  iv: string
  ciphertext: string
  sig: string
}

/** Which public MLS commits this client is willing to apply. */
export type HandshakeAccept = {
  coordinatorId: string
  authorizedRemovals: ReadonlySet<string>
  authorizedAdds: ReadonlySet<string>
}

export type MediaStreamIdentity = {
  sender: string
  kind: 'screen' | 'camera' | 'audio'
  streamId: string
}

export type MlsCommitBundle = {
  welcome: Uint8Array | null
  commit: Uint8Array
}

export type RoomCryptoPhase =
  | 'Uninitialized'
  | 'Creating'
  | 'AwaitingWelcome'
  | 'Joining'
  | 'Established'
  | 'Closed'

export type WelcomeExpect = {
  coordinatorPeerId: string
  coordinatorSignatureKey: Uint8Array
}

export type HandshakeResult = {
  status: 'welcome' | 'commit' | 'key-package' | 'rejected' | 'ignored'
  reason?: string
  epoch?: number
}

const te = new TextEncoder()
const td = new TextDecoder()
const SENDER_TRANSCRIPT_PREFIX = 'p2p.kiwi/control-sender/v2'

const toB64 = (bytes: Uint8Array): string => toBase64Url(bytes)

const basicCredentialAuth: AuthenticationService = {
  batchSize: 32,
  async validateCredentialBatch(batches) {
    for (const batch of batches) {
      for (const item of batch) {
        const credential = item.credential
        if (
          !isDefaultCredential(credential) ||
          credential.credentialType !== defaultCredentialTypes.basic ||
          credential.identity.length === 0
        ) {
          return { kind: 'error', error: 'unsupported credential' }
        }
      }
    }
    return { kind: 'ok' }
  },
}

const mlsContext = (cipherSuite: CiphersuiteImpl): MlsContext => ({
  cipherSuite,
  authService: basicCredentialAuth,
})

const wipe = (keys: readonly Uint8Array[]): void => {
  for (const key of keys) zeroOutUint8Array(key)
}

const decodeWire = (bytes: Uint8Array): MlsMessage | undefined => decode(mlsMessageDecoder, bytes)

const ALLOWED: Record<RoomCryptoPhase, RoomCryptoPhase[]> = {
  Uninitialized: ['Creating', 'AwaitingWelcome', 'Closed'],
  Creating: ['Established', 'Closed'],
  AwaitingWelcome: ['Joining', 'Closed'],
  Joining: ['Established', 'AwaitingWelcome', 'Closed'],
  Established: ['Closed'],
  Closed: [],
}

/**
 * JavaScript cannot guarantee that zeroed bytes are gone from the engine, JIT copies,
 * or typed-array views. zeroOutUint8Array is best-effort for secrets this object owns.
 * ts-mls aliases signaturePrivateKey into ClientState and hpkePrivateKey into the private
 * path. Those buffers are the live group keys (and, for the signature key, the device key)
 * and are never wiped while the group is active.
 */
export class RoomCrypto {
  private cs: CiphersuiteImpl | null = null
  private state: ClientState | null = null
  private keyPackage: { publicPackage: KeyPackage; privatePackage: PrivateKeyPackage } | null = null
  private keys = new Map<string, CryptoKey>()
  private seq = 0
  private replay = new ReplayCache()
  private leafIndex = new Map<string, number>()
  private leafSignatures = new Map<string, Uint8Array>()
  private pinnedKeys = new Map<string, Uint8Array>()
  private devicePublicKey = new Uint8Array()
  private lifecycle: RoomCryptoPhase = 'Uninitialized'
  private generation = 0
  private queue: Promise<unknown> = Promise.resolve()
  roomId = ''
  localPeerId = ''
  epoch = 0
  fingerprint = ''
  private members = new Map<string, string>()

  get phase(): RoomCryptoPhase {
    return this.lifecycle
  }

  isReady(): boolean {
    return this.lifecycle === 'Established' && this.state !== null && this.cs !== null
  }

  hasRemoteMembers(): boolean {
    return this.leafIndex.size > 1
  }

  async initSuite(): Promise<CiphersuiteImpl> {
    if (this.cs) return this.cs
    this.cs = await getCiphersuiteImpl(CIPHERSUITE, nobleCryptoProvider)
    return this.cs
  }

  private transition(next: RoomCryptoPhase): void {
    if (!ALLOWED[this.lifecycle].includes(next)) {
      throw new Error(`illegal crypto transition ${this.lifecycle} -> ${next}`)
    }
    this.lifecycle = next
  }

  private run<T>(op: () => Promise<T>, allowClosed = false): Promise<T> {
    const seen = this.generation
    const next = this.queue.then(async () => {
      if (!allowClosed && (this.generation !== seen || this.lifecycle === 'Closed')) {
        throw new Error('stale crypto operation')
      }
      return op()
    })
    this.queue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async prepare(
    roomId: string,
    localPeerId: string,
    identity: DeviceIdentity,
  ): Promise<CiphersuiteImpl> {
    const cs = await this.initSuite()
    this.roomId = roomId
    this.localPeerId = localPeerId
    this.fingerprint = identity.fingerprint
    this.devicePublicKey = new Uint8Array(identity.publicKey)
    this.members.set(localPeerId, identity.fingerprint)
    this.pinnedKeys.set(localPeerId, identity.publicKey)
    const credential = {
      credentialType: defaultCredentialTypes.basic,
      identity: te.encode(localPeerId),
    }
    this.keyPackage = await generateKeyPackageWithKey({
      credential,
      capabilities: defaultCapabilities(),
      lifetime: defaultLifetime(),
      extensions: [],
      signatureKeyPair: { signKey: identity.privateKey, publicKey: identity.publicKey },
      cipherSuite: cs,
    })
    return cs
  }

  /**
   * Drop the one-time HPKE init key. Do not wipe signaturePrivateKey or hpkePrivateKey:
   * createGroup and joinGroup retain those same buffers on ClientState.
   */
  private dropInitKey(): void {
    const init = this.keyPackage?.privatePackage.initPrivateKey
    this.keyPackage = null
    if (!init) return
    if (this.state?.signaturePrivateKey === init) return
    if (this.privatePathHolds(this.state, init)) return
    zeroOutUint8Array(init)
  }

  private privatePathHolds(state: ClientState | null, key: Uint8Array): boolean {
    const keys = state?.privatePath?.privateKeys
    if (!keys) return false
    return Object.values(keys).some((value) => value === key)
  }

  async createRoom(roomId: string, localPeerId: string, identity: DeviceIdentity): Promise<void> {
    await this.run(async () => {
      if (this.lifecycle !== 'Uninitialized') throw new Error('room crypto cannot be reused')
      this.transition('Creating')
      try {
        const cs = await this.prepare(roomId, localPeerId, identity)
        if (!this.keyPackage) throw new Error('key package missing')
        const created = await createGroup({
          context: mlsContext(cs),
          groupId: te.encode(roomId),
          keyPackage: this.keyPackage.publicPackage,
          privateKeyPackage: this.keyPackage.privatePackage,
        })
        this.adoptState(created)
        this.dropInitKey()
        this.transition('Established')
      } catch (error) {
        this.dropInitKey()
        this.lifecycle = 'Closed'
        throw error
      }
    })
  }

  async prepareJoiner(
    roomId: string,
    localPeerId: string,
    identity: DeviceIdentity,
  ): Promise<void> {
    await this.run(async () => {
      if (this.lifecycle !== 'Uninitialized') throw new Error('room crypto cannot be reused')
      await this.prepare(roomId, localPeerId, identity)
      this.transition('AwaitingWelcome')
    })
  }

  pinDeviceKey(peerId: string, publicKey: Uint8Array): void {
    if (this.lifecycle === 'Closed' || !peerId || publicKey.length === 0) return
    const existing = this.pinnedKeys.get(peerId)
    if (existing && !bytesEqual(existing, publicKey)) return
    this.pinnedKeys.set(peerId, publicKey)
  }

  localKeyPackage(): KeyPackage | null {
    if (this.lifecycle !== 'AwaitingWelcome') return null
    return this.keyPackage?.publicPackage ?? null
  }

  encodeKeyPackage(): Uint8Array | null {
    const keyPackage = this.localKeyPackage()
    if (!keyPackage) return null
    return encode(mlsMessageEncoder, {
      version: protocolVersions.mls10,
      wireformat: wireformats.mls_key_package,
      keyPackage,
    })
  }

  decodeKeyPackage(bytes: Uint8Array): KeyPackage | null {
    const msg = decodeWire(bytes)
    if (!msg || msg.wireformat !== wireformats.mls_key_package) return null
    return msg.keyPackage
  }

  async addMember(
    keyPackage: KeyPackage,
    peerId: string,
    fingerprint: string,
    devicePublicKey: Uint8Array,
  ): Promise<MlsCommitBundle | null> {
    return this.run(async () => {
      if (this.lifecycle !== 'Established' || !this.state || !this.cs) return null
      const claimed = credentialPeerId(keyPackage)
      if (!peerId || claimed !== peerId || this.leafIndex.has(peerId)) return null
      if (!bytesEqual(keyPackage.leafNode.signaturePublicKey, devicePublicKey)) return null
      const pinned = this.pinnedKeys.get(peerId)
      if (pinned && !bytesEqual(pinned, devicePublicKey)) return null
      const result = await createCommit({
        context: mlsContext(this.cs),
        state: this.state,
        extraProposals: [{ proposalType: defaultProposalTypes.add, add: { keyPackage } }],
        ratchetTreeExtension: true,
        wireAsPublicMessage: true,
      })
      if (this.candidateRejection(result.newState, null)) {
        wipe(result.consumedOnReject)
        return null
      }
      this.pinnedKeys.set(peerId, devicePublicKey)
      this.members.set(peerId, fingerprint)
      this.adoptState(result.newState)
      wipe(result.consumed)
      const commit = encode(mlsMessageEncoder, result.commit)
      const welcome = result.welcome ? encode(mlsMessageEncoder, result.welcome) : null
      return { welcome, commit }
    })
  }

  leafOf(peerId: string): number | undefined {
    return this.leafIndex.get(peerId)
  }

  signatureKey(peerId: string): Uint8Array | undefined {
    return this.leafSignatures.get(peerId)
  }

  async removeMember(peerId: string): Promise<Uint8Array | null> {
    return this.run(async () => {
      if (this.lifecycle !== 'Established' || !this.state || !this.cs) return null
      const removed = this.leafIndex.get(peerId)
      if (removed === undefined) return null
      const result = await createCommit({
        context: mlsContext(this.cs),
        state: this.state,
        extraProposals: [{ proposalType: defaultProposalTypes.remove, remove: { removed } }],
        wireAsPublicMessage: true,
      })
      if (this.candidateRejection(result.newState, null)) {
        wipe(result.consumedOnReject)
        return null
      }
      this.members.delete(peerId)
      this.pinnedKeys.delete(peerId)
      this.adoptState(result.newState)
      wipe(result.consumed)
      return encode(mlsMessageEncoder, result.commit)
    })
  }

  async handleHandshakeMessage(
    bytes: Uint8Array,
    options?: {
      accept?: HandshakeAccept
      kind?: MlsFrameKind
      welcome?: WelcomeExpect
    },
  ): Promise<HandshakeResult> {
    try {
      return await this.run(() => this.applyHandshake(bytes, options))
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'handshake failed'
      return { status: 'rejected', reason }
    }
  }

  private async applyHandshake(
    bytes: Uint8Array,
    options?: {
      accept?: HandshakeAccept
      kind?: MlsFrameKind
      welcome?: WelcomeExpect
    },
  ): Promise<HandshakeResult> {
    const msg = decodeWire(bytes)
    if (!msg) return { status: 'ignored', reason: 'undecodable' }
    if (!options?.kind || !mlsKindMatchesWire(options.kind, msg.wireformat)) {
      return { status: 'rejected', reason: 'frame kind mismatch' }
    }
    if (msg.wireformat === wireformats.mls_key_package) return { status: 'key-package' }
    if (msg.wireformat === wireformats.mls_welcome)
      return this.applyWelcome(msg.welcome, options.welcome)
    if (this.lifecycle !== 'Established' || !this.state || !this.cs) {
      return { status: 'ignored', reason: 'group is not established' }
    }
    if (msg.wireformat === wireformats.mls_private_message)
      return { status: 'ignored', reason: 'private message' }
    if (msg.wireformat !== wireformats.mls_public_message)
      return { status: 'ignored', reason: 'unsupported wire' }
    if (!options.accept || !this.commitIsAuthorized(msg.publicMessage.content, options.accept)) {
      return { status: 'ignored', reason: 'commit is not authorized' }
    }
    const result = await processPublicMessage({
      context: mlsContext(this.cs),
      state: this.state,
      publicMessage: msg.publicMessage,
    })
    const rejection = this.candidateRejection(result.newState, null)
    if (rejection) return { status: 'rejected', reason: rejection }
    this.adoptState(result.newState)
    wipe(result.consumed)
    return { status: 'commit', epoch: this.epoch }
  }

  private async applyWelcome(welcome: Welcome, expect?: WelcomeExpect): Promise<HandshakeResult> {
    if (this.lifecycle !== 'AwaitingWelcome') {
      return { status: 'rejected', reason: 'welcome is not expected' }
    }
    if (!this.keyPackage || !this.cs) {
      return { status: 'rejected', reason: 'key package missing' }
    }
    if (!expect?.coordinatorPeerId || expect.coordinatorSignatureKey.length !== 32) {
      return { status: 'rejected', reason: 'coordinator identity missing' }
    }
    this.transition('Joining')
    let candidate: ClientState
    try {
      candidate = await joinGroup({
        context: mlsContext(this.cs),
        welcome,
        keyPackage: this.keyPackage.publicPackage,
        privateKeys: this.keyPackage.privatePackage,
      })
    } catch {
      this.dropInitKey()
      this.transition('AwaitingWelcome')
      return { status: 'rejected', reason: 'welcome rejected' }
    }
    const rejection = this.candidateRejection(candidate, expect)
    if (rejection) {
      this.dropInitKey()
      this.transition('AwaitingWelcome')
      return { status: 'rejected', reason: rejection }
    }
    this.adoptState(candidate)
    this.dropInitKey()
    this.transition('Established')
    return { status: 'welcome', epoch: this.epoch }
  }

  private candidateRejection(state: ClientState, expect: WelcomeExpect | null): string | null {
    if (!bytesEqual(state.groupContext.groupId, te.encode(this.roomId))) return 'group id mismatch'
    const indexed = indexLeaves(state)
    if (!indexed) return 'duplicate member credential'
    const localSig = indexed.sigs.get(this.localPeerId)
    if (!localSig || !bytesEqual(localSig, this.devicePublicKey)) return 'local identity mismatch'
    if (expect) {
      const coordinator = indexed.sigs.get(expect.coordinatorPeerId)
      if (!coordinator || !bytesEqual(coordinator, expect.coordinatorSignatureKey)) {
        return 'coordinator identity mismatch'
      }
    }
    for (const [peerId, signature] of indexed.sigs) {
      const pinned = this.pinnedKeys.get(peerId)
      if (pinned && !bytesEqual(pinned, signature)) return 'pinned device key mismatch'
    }
    return null
  }

  private adoptState(state: ClientState): void {
    const indexed = indexLeaves(state)
    if (!indexed) throw new Error('duplicate member credential')
    this.state = state
    this.epoch = Number(state.groupContext.epoch)
    this.keys.clear()
    this.leafIndex = indexed.index
    this.leafSignatures = indexed.sigs
  }

  private peerIdForLeaf(index: number): string | undefined {
    for (const [peerId, leaf] of this.leafIndex) {
      if (leaf === index) return peerId
    }
    return undefined
  }

  private commitIsAuthorized(content: FramedContent, accept: HandshakeAccept): boolean {
    if (content.contentType !== contentTypes.commit) return false
    if (content.sender.senderType !== senderTypes.member) return false
    const senderId = this.peerIdForLeaf(content.sender.leafIndex)
    if (!senderId || content.commit.proposals.length === 0) return false
    for (const item of content.commit.proposals) {
      if (item.proposalOrRefType !== proposalOrRefTypes.proposal) return false
      const proposal = item.proposal
      if (!isDefaultProposal(proposal)) return false
      if (proposal.proposalType === defaultProposalTypes.remove) {
        const peerId = this.peerIdForLeaf(proposal.remove.removed)
        if (!peerId || !accept.authorizedRemovals.has(peerId)) return false
        continue
      }
      if (proposal.proposalType === defaultProposalTypes.add) {
        const peerId = credentialPeerId(proposal.add.keyPackage)
        if (!peerId || this.leafIndex.has(peerId)) return false
        if (senderId !== accept.coordinatorId) return false
        if (this.localPeerId === accept.coordinatorId && !accept.authorizedAdds.has(peerId)) {
          return false
        }
        const pinned = this.pinnedKeys.get(peerId)
        if (pinned && !bytesEqual(pinned, proposal.add.keyPackage.leafNode.signaturePublicKey)) {
          return false
        }
        continue
      }
      return false
    }
    return true
  }

  private async appKey(domain: AppDomain): Promise<CryptoKey> {
    const cached = this.keys.get(domain)
    if (cached) return cached
    if (!this.state || !this.cs) throw new Error('room crypto is not ready')
    const raw = await mlsExporter(
      this.state.keySchedule.exporterSecret,
      exporterLabel(domain),
      te.encode(`${this.roomId}|${this.epoch}`),
      16,
      this.cs,
    )
    const key = await deriveAesKey(raw)
    this.keys.set(domain, key)
    return key
  }

  async encryptApplication(
    domain: AppDomain,
    plaintext: Uint8Array,
  ): Promise<EncryptedApplication> {
    return this.run(async () => {
      if (this.lifecycle !== 'Established' || !this.state || !this.cs) {
        throw new Error('room crypto is not ready')
      }
      const sender = this.localPeerId
      const key = await this.appKey(domain)
      const seq = ++this.seq
      const aad = encodeAad([CRYPTO_PROTOCOL_VERSION, this.roomId, this.epoch, sender, domain, seq])
      const { iv, ciphertext } = await encryptAead(key, plaintext, aad)
      const sealed = {
        epoch: this.epoch,
        sender,
        domain,
        seq,
        iv: toB64(iv),
        ciphertext: toB64(ciphertext),
      }
      const sig = await this.cs.signature.sign(
        this.state.signaturePrivateKey,
        this.senderTranscript(sealed),
      )
      return { ...sealed, sig: toB64(sig) }
    })
  }

  async decryptApplication(message: EncryptedApplication): Promise<Uint8Array> {
    return this.run(async () => {
      if (this.lifecycle !== 'Established' || !this.state || !this.cs) {
        throw new Error('room crypto is not ready')
      }
      if (message.epoch !== this.epoch) throw new Error('wrong epoch')
      if (!message.sig) throw new Error('missing sender signature')
      const replayKey = controlReplayKey({
        epoch: message.epoch,
        sender: message.sender,
        opId: `${message.domain}:${message.seq}`,
        roomId: this.roomId,
      })
      if (this.replay.has(replayKey)) throw new Error('replayed application message')
      const publicKey = this.leafSignatures.get(message.sender)
      if (!publicKey) throw new Error('unknown sender')
      const verified = await this.cs.signature.verify(
        publicKey,
        this.senderTranscript(message),
        fromBase64Url(message.sig),
      )
      if (!verified) throw new Error('invalid sender signature')
      if (!this.replay.remember(replayKey)) throw new Error('replayed application message')
      const key = await this.appKey(message.domain)
      const aad = encodeAad([
        CRYPTO_PROTOCOL_VERSION,
        this.roomId,
        message.epoch,
        message.sender,
        message.domain,
        message.seq,
      ])
      return decryptAead(
        key,
        { iv: fromBase64Url(message.iv), ciphertext: fromBase64Url(message.ciphertext) },
        aad,
      )
    })
  }

  private senderTranscript(message: {
    epoch: number
    sender: string
    domain: string
    seq: number
    iv: string
    ciphertext: string
  }): Uint8Array {
    return te.encode(
      [
        SENDER_TRANSCRIPT_PREFIX,
        CRYPTO_PROTOCOL_VERSION,
        this.roomId,
        message.epoch,
        message.sender,
        message.domain,
        message.seq,
        message.iv,
        message.ciphertext,
      ].join('|'),
    )
  }

  async exportMediaKey(stream: MediaStreamIdentity): Promise<Uint8Array> {
    return this.run(async () => {
      if (this.lifecycle !== 'Established' || !this.state || !this.cs) {
        throw new Error('room crypto is not ready')
      }
      const mediaKind = stream.kind === 'audio' ? 'audio' : 'video'
      return mlsExporter(
        this.state.keySchedule.exporterSecret,
        exporterLabel('media', `${mediaKind}/${stream.sender}`),
        te.encode(
          `${this.roomId}|${this.epoch}|${stream.sender}|${mediaKind}|${CRYPTO_PROTOCOL_VERSION}`,
        ),
        16,
        this.cs,
      )
    })
  }

  getVerificationInfo(): VerificationInfo {
    const securityCode = this.fingerprint.slice(0, 24).toUpperCase()
    return {
      roomId: this.roomId,
      epoch: this.epoch,
      fingerprint: this.fingerprint,
      members: [...this.members.entries()].map(([peerId, fingerprint]) => ({
        peerId,
        fingerprint,
      })),
      securityCode,
    }
  }

  rememberMember(peerId: string, fingerprint: string): void {
    if (this.lifecycle === 'Closed') return
    this.members.set(peerId, fingerprint)
  }

  memberFingerprint(peerId: string): string | undefined {
    return this.members.get(peerId)
  }

  async dispose(): Promise<void> {
    await this.run(async () => {
      if (this.lifecycle === 'Closed') return
      this.generation += 1
      this.dropInitKey()
      this.state = null
      this.keys.clear()
      this.replay.clear()
      this.leafIndex.clear()
      this.leafSignatures.clear()
      this.pinnedKeys.clear()
      this.members.clear()
      this.epoch = 0
      this.lifecycle = 'Closed'
    }, true)
  }
}

export const fingerprintFromPublicKey = (publicKey: Uint8Array): string =>
  bytesToHex(publicKey).slice(0, 32)

export const credentialPeerId = (keyPackage: KeyPackage): string | null => {
  const cred = keyPackage.leafNode.credential
  if (!isDefaultCredential(cred) || cred.credentialType !== defaultCredentialTypes.basic)
    return null
  const peerId = td.decode(cred.identity)
  return peerId || null
}

const indexLeaves = (
  state: ClientState,
): { index: Map<string, number>; sigs: Map<string, Uint8Array> } | null => {
  const index = new Map<string, number>()
  const sigs = new Map<string, Uint8Array>()
  const seenSignatures: Uint8Array[] = []
  const tree = state.ratchetTree
  for (let i = 0; i * 2 < tree.length; i += 1) {
    const node = tree[2 * i]
    if (!node || node.nodeType !== nodeTypes.leaf) continue
    const cred = node.leaf.credential
    if (!isDefaultCredential(cred) || cred.credentialType !== defaultCredentialTypes.basic) {
      return null
    }
    const peerId = td.decode(cred.identity)
    if (!peerId || index.has(peerId)) return null
    const signature = node.leaf.signaturePublicKey
    if (seenSignatures.some((existing) => bytesEqual(existing, signature))) return null
    seenSignatures.push(signature)
    index.set(peerId, i)
    sigs.set(peerId, signature)
  }
  return { index, sigs }
}
