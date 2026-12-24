import { encodeAwarenessUpdate, applyAwarenessUpdate } from 'y-protocols/awareness'
import { fromBase64Url, toBase64Url, type AppDomain } from '../crypto/constants'
import type { EncryptedApplication } from '../crypto/roomCrypto'
import type { PeerLink } from '../session/peerLink'
import { sha256Hex } from '../../../shared/kiwiboard/hash'
import { referencedBlobHashes } from '../../../shared/kiwiboard/snapshot'
import { isBlobHash } from '../../../shared/kiwiboard/types'
import { boardState } from './boardState.svelte'
import { notifyBoardBlobs } from './blobEvents'
import type { BoardEngine } from './engine'
import { BlobAssembler, chunkBlob, decodeChunkFrame, encodeChunkFrame } from './blobTransfer'
import { parseBoardSyncMessage, type BoardSyncMessage } from './protocol'

type CryptoPort = {
  encryptApplication: (domain: AppDomain, plaintext: Uint8Array) => Promise<EncryptedApplication>
  decryptApplication: (message: EncryptedApplication) => Promise<Uint8Array>
  isReady: () => boolean
}

export class BoardSessionSync {
  private assembler = new BlobAssembler()
  private crypto: CryptoPort | null = null
  private links = (): Iterable<PeerLink> => []
  private boundEngine: BoardEngine | null = null
  private boundDoc: BoardEngine['doc'] | null = null
  private boundAwareness: BoardEngine['awareness'] | null = null
  private unbindDoc: (() => void) | null = null
  private unbindAwareness: (() => void) | null = null
  private pendingMessages: Array<{ link: PeerLink; raw: string }> = []
  private pendingBlobs: ArrayBuffer[] = []

  attach(opts: { crypto: CryptoPort; links: () => Iterable<PeerLink> }): void {
    this.crypto = opts.crypto
    this.links = opts.links
    this.bindEngine()
    void this.flushPending()
  }

  bindEngine(): void {
    const engine = boardState.engine
    if (!engine) return
    if (
      this.boundEngine === engine &&
      this.boundDoc === engine.doc &&
      this.boundAwareness === engine.awareness
    ) {
      return
    }
    this.unbindEngine()
    this.boundEngine = engine
    this.boundDoc = engine.doc
    this.boundAwareness = engine.awareness
    const onDocUpdate = (update: Uint8Array, origin: unknown): void => {
      // Remote applies can synchronously write local snapshot updates. Those
      // nested writes are new clocks and must be broadcast, or the other peer
      // will stall on pendingStructs. Only the remote update itself is skipped.
      if (origin === 'remote') return
      const boardId = engine.currentBoardId()
      if (!boardId) return
      void this.broadcast({
        t: 'board-update',
        boardId,
        update: toBase64Url(update),
      })
    }
    const onAwarenessUpdate = (): void => {
      const boardId = engine.currentBoardId()
      if (!boardId) return
      const update = encodeAwarenessUpdate(engine.awareness, [engine.doc.clientID])
      void this.broadcast({
        t: 'board-awareness',
        boardId,
        update: toBase64Url(update),
      })
    }
    engine.doc.on('update', onDocUpdate)
    engine.awareness.on('update', onAwarenessUpdate)
    this.unbindDoc = () => engine.doc.off('update', onDocUpdate)
    this.unbindAwareness = () => engine.awareness.off('update', onAwarenessUpdate)
  }

  detach(): void {
    this.unbindEngine()
    this.crypto = null
    this.pendingMessages = []
    this.pendingBlobs = []
  }

  private unbindEngine(): void {
    this.unbindDoc?.()
    this.unbindAwareness?.()
    this.unbindDoc = null
    this.unbindAwareness = null
    this.boundEngine = null
    this.boundDoc = null
    this.boundAwareness = null
  }

  async onBoardOpen(link: PeerLink): Promise<void> {
    const engine = boardState.engine
    const boardId = engine?.currentBoardId()
    if (!engine || !boardId) return
    await this.send(link, {
      t: 'board-hello',
      boardId,
      vector: toBase64Url(engine.encodeStateVector()),
    })
    await this.send(link, {
      t: 'blob-have',
      boardId,
      hashes: [...engine.blobs.keys()],
    })
    await this.sendAwareness(link)
  }

  async onBoardMessage(link: PeerLink, raw: string): Promise<void> {
    if (!boardState.engine) {
      this.pendingMessages.push({ link, raw })
      return
    }
    if (!this.crypto?.isReady()) {
      this.pendingMessages.push({ link, raw })
      return
    }
    let sealed: EncryptedApplication
    try {
      sealed = JSON.parse(raw) as EncryptedApplication
    } catch {
      return
    }
    if (sealed.domain !== 'board') return
    let plain: Uint8Array
    try {
      plain = await this.crypto.decryptApplication(sealed)
    } catch {
      return
    }
    const msg = parseBoardSyncMessage(JSON.parse(new TextDecoder().decode(plain)))
    if (!msg) return
    await this.handle(link, msg)
  }

  async onBoardBlob(frame: ArrayBuffer): Promise<void> {
    if (!boardState.engine) {
      this.pendingBlobs.push(frame)
      return
    }
    if (!this.crypto?.isReady() || !boardState.engine) {
      this.pendingBlobs.push(frame)
      return
    }
    const bytes = new Uint8Array(frame)
    let sealed: EncryptedApplication
    try {
      sealed = JSON.parse(new TextDecoder().decode(bytes)) as EncryptedApplication
    } catch {
      return
    }
    if (sealed.domain !== 'board-blob') return
    let plain: Uint8Array
    try {
      plain = await this.crypto.decryptApplication(sealed)
    } catch {
      return
    }
    const chunk = decodeChunkFrame(plain)
    if (!chunk || !isBlobHash(chunk.hash)) return
    const assembled = this.assembler.add(chunk)
    if (!assembled) return
    const hash = await sha256Hex(assembled)
    if (hash !== chunk.hash) return
    const board = boardState.engine.tryBoard()
    const allowed = board ? referencedBlobHashes(board) : []
    if (!allowed.includes(hash) && !boardState.engine.missingBlobHashes().includes(hash)) return
    boardState.engine.blobs.set(hash, assembled)
    notifyBoardBlobs()
    boardState.scheduleSave()
  }

  private async handle(link: PeerLink, msg: BoardSyncMessage): Promise<void> {
    const engine = boardState.engine
    const boardId = engine?.currentBoardId()
    if (!engine || (boardId && boardId !== msg.boardId)) return
    if (msg.t === 'board-hello') {
      const diff = engine.encodeDiff(fromBase64Url(msg.vector))
      await this.send(link, {
        t: 'board-update',
        boardId: msg.boardId,
        update: toBase64Url(diff),
      })
      await this.sendAwareness(link)
      return
    }
    if (msg.t === 'board-update') {
      try {
        engine.applyRemoteUpdate(fromBase64Url(msg.update))
      } catch (error) {
        console.error(error)
      }
      if (engine.doc.store.pendingStructs) {
        const boardId = engine.currentBoardId() ?? msg.boardId
        await this.send(link, {
          t: 'board-hello',
          boardId,
          vector: toBase64Url(engine.encodeStateVector()),
        })
      }
      await this.requestMissing(link)
      return
    }
    if (msg.t === 'board-awareness') {
      applyAwarenessUpdate(engine.awareness, fromBase64Url(msg.update), 'remote')
      return
    }
    if (msg.t === 'blob-have') {
      const need = engine.missingBlobHashes().filter((hash) => msg.hashes.includes(hash))
      if (need.length) {
        await this.send(link, { t: 'blob-need', boardId: msg.boardId, hashes: need })
      }
      return
    }
    if (msg.t === 'blob-need') {
      for (const hash of msg.hashes) {
        if (!isBlobHash(hash)) continue
        const board = engine.tryBoard()
        if (!board || !referencedBlobHashes(board).includes(hash)) continue
        const bytes = engine.blobs.get(hash)
        if (!bytes) continue
        await this.sendBlob(link, hash, bytes)
      }
    }
  }

  async flushPending(): Promise<void> {
    this.bindEngine()
    if (!boardState.engine) return
    const messages = this.pendingMessages
    const blobs = this.pendingBlobs
    this.pendingMessages = []
    this.pendingBlobs = []
    for (const item of messages) await this.onBoardMessage(item.link, item.raw)
    for (const frame of blobs) await this.onBoardBlob(frame)
  }

  async syncOpenLinks(): Promise<void> {
    this.bindEngine()
    await this.flushPending()
    for (const link of this.links()) {
      await this.onBoardOpen(link)
    }
  }

  private async requestMissing(link: PeerLink): Promise<void> {
    const engine = boardState.engine
    const boardId = engine?.currentBoardId()
    if (!engine || !boardId) return
    const missing = engine.missingBlobHashes()
    if (!missing.length) return
    await this.send(link, { t: 'blob-need', boardId, hashes: missing })
  }

  private async broadcast(msg: BoardSyncMessage): Promise<void> {
    for (const link of this.links()) {
      await this.send(link, msg)
    }
  }

  private async sendAwareness(link: PeerLink): Promise<void> {
    const engine = boardState.engine
    const boardId = engine?.currentBoardId()
    if (!engine || !boardId) return
    await this.send(link, {
      t: 'board-awareness',
      boardId,
      update: toBase64Url(encodeAwarenessUpdate(engine.awareness, [engine.doc.clientID])),
    })
  }

  private async send(link: PeerLink, msg: BoardSyncMessage): Promise<void> {
    if (!this.crypto?.isReady()) return
    const sealed = await this.crypto.encryptApplication(
      'board',
      new TextEncoder().encode(JSON.stringify(msg)),
    )
    link.sendBoard(JSON.stringify(sealed))
  }

  private async sendBlob(link: PeerLink, hash: string, bytes: Uint8Array): Promise<void> {
    if (!this.crypto?.isReady()) return
    for (const chunk of chunkBlob(hash, bytes)) {
      const sealed = await this.crypto.encryptApplication('board-blob', encodeChunkFrame(chunk))
      link.sendBoardBlob(new TextEncoder().encode(JSON.stringify(sealed)).buffer)
    }
  }
}

export const boardSessionSync = new BoardSessionSync()
