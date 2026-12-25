import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { extractBlocks, syncDocBlocks } from '../../../shared/kiwiboard/blocks'
import { createDefaultBoard, emptyDocContent } from '../../../shared/kiwiboard/defaults'
import { sha256Hex } from '../../../shared/kiwiboard/hash'
import { newBoardId, newDotId, nowMs } from '../../../shared/kiwiboard/ids'
import { addLink, dropDotLinks, linkedIds, removeLink } from '../../../shared/kiwiboard/links'
import { isBoardDocument } from '../../../shared/kiwiboard/schema'
import {
  cloneBoard,
  diffBoards,
  makeHistoryEntry,
  referencedBlobHashes,
  touchBoard,
} from '../../../shared/kiwiboard/snapshot'
import type {
  Actor,
  BoardDiff,
  BoardDocument,
  BoardDot,
  ChatDot,
  DocDot,
  FileDot,
  HistoryEntry,
  HistoryIndex,
  MessageType,
  ShapeDot,
  ShapeKind,
  SpanDot,
} from '../../../shared/kiwiboard/types'
import {
  applyDocUpdate,
  boardFromYDoc,
  createBoardDoc,
  encodeDiff,
  encodeDoc,
  encodeStateVector,
  boardIdFromYDoc,
  writeBoardToYDoc,
  writeDocSnapshotToYDoc,
} from './ydoc'
import { isLinear, reboundLinear } from './canvasDraw'
import {
  DOC_SNAPSHOT_ORIGIN,
  deleteDocFragment,
  readDocFragment,
  replaceDocFragment,
  seedBoardDocFragments,
  seedDocFragment,
} from './docFragment'
import { awarenessUser } from './presence'
import { notifyBoardBlobs } from './blobEvents'

export type EngineListener = (board: BoardDocument) => void

export const CANVAS_ORIGIN = 'canvas'

export class BoardEngine {
  readonly actor: Actor
  doc: Y.Doc
  awareness: Awareness
  blobs = new Map<string, Uint8Array>()
  historyIndex: HistoryIndex = { snapshots: [] }
  history = new Map<string, BoardDocument>()
  private listeners = new Set<EngineListener>()
  private syncingDocs = false
  private canvasUndo: Y.UndoManager | null = null

  constructor(actor: Actor, board?: BoardDocument) {
    this.actor = actor
    const initial =
      board ??
      createDefaultBoard({
        boardId: newBoardId(),
        title: 'Kiwi Board',
        actor,
      })
    this.doc = createBoardDoc(initial)
    this.awareness = new Awareness(this.doc)
    this.awareness.setLocalStateField('user', awarenessUser(actor))
    this.bindDoc()
  }

  get board(): BoardDocument {
    const board = this.tryBoard()
    if (!board) throw new Error('board document is invalid')
    return board
  }

  tryBoard(): BoardDocument | null {
    return boardFromYDoc(this.doc)
  }

  currentBoardId(): string | null {
    return boardIdFromYDoc(this.doc) ?? this.tryBoard()?.boardId ?? null
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener)
    const board = this.tryBoard()
    if (board) listener(board)
    return () => this.listeners.delete(listener)
  }

  loadBoard(
    board: BoardDocument,
    blobs?: Record<string, Uint8Array>,
    yjsUpdate?: Uint8Array,
  ): void {
    if (!isBoardDocument(board)) throw new Error('invalid board')
    this.canvasUndo?.destroy()
    this.canvasUndo = null
    this.doc.destroy()
    this.awareness.destroy()
    if (yjsUpdate && yjsUpdate.byteLength > 0) {
      this.doc = new Y.Doc()
      applyDocUpdate(this.doc, yjsUpdate)
      seedBoardDocFragments(this.doc, board)
    } else {
      this.doc = createBoardDoc(board)
    }
    this.awareness = new Awareness(this.doc)
    this.awareness.setLocalStateField('user', awarenessUser(this.actor))
    this.blobs = new Map(Object.entries(blobs ?? {}))
    this.bindDoc()
    this.emit()
  }

  applyRemoteUpdate(update: Uint8Array): void {
    applyDocUpdate(this.doc, update)
    this.emit()
  }

  encodeUpdate(): Uint8Array {
    return encodeDoc(this.doc)
  }

  encodeStateVector(): Uint8Array {
    return encodeStateVector(this.doc)
  }

  encodeDiff(remoteVector: Uint8Array): Uint8Array {
    return encodeDiff(this.doc, remoteVector)
  }

  snapshot(): BoardDocument {
    const board = this.tryBoard()
    if (!board) throw new Error('board document is invalid')
    return cloneBoard(board)
  }

  blobRecord(): Record<string, Uint8Array> {
    return Object.fromEntries(this.blobs.entries())
  }

  missingBlobHashes(): string[] {
    const board = this.tryBoard()
    if (!board) return []
    return referencedBlobHashes(board).filter((hash) => !this.blobs.has(hash))
  }

  async putBlob(bytes: Uint8Array): Promise<string> {
    const hash = await sha256Hex(bytes)
    this.blobs.set(hash, bytes)
    notifyBoardBlobs()
    return hash
  }

  createDot(
    partial: {
      [K in BoardDot as K['kind']]: Omit<
        K,
        'boardId' | 'createdBy' | 'createdAt' | 'lastModifiedBy' | 'lastModifiedAt' | 'linkedTo'
      > & { linkedTo?: string[] }
    }[BoardDot['kind']],
    origin?: unknown,
  ): BoardDot {
    const at = nowMs()
    const board = this.snapshot()
    const dot = {
      ...partial,
      boardId: board.boardId,
      createdBy: this.actor.id,
      createdAt: at,
      lastModifiedBy: this.actor.id,
      lastModifiedAt: at,
      linkedTo: partial.linkedTo ?? [],
    } as BoardDot
    board.dots[dot.id] = dot
    this.commit(board, origin)
    return dot
  }

  updateDot(id: string, patch: Record<string, unknown>, origin?: unknown): BoardDot {
    const board = this.snapshot()
    const current = board.dots[id]
    if (!current) throw new Error('dot not found')
    const next = {
      ...current,
      ...patch,
      id: current.id,
      kind: current.kind,
      boardId: current.boardId,
    }
    next.lastModifiedBy = this.actor.id
    next.lastModifiedAt = nowMs()
    if (patch.title === '' || patch.title === null) delete next.title
    if (patch.description === '' || patch.description === null) delete next.description
    board.dots[id] = next as BoardDot
    this.commit(board, origin)
    return board.dots[id]
  }

  deleteDot(id: string, origin?: unknown): void {
    const board = this.snapshot()
    const dot = board.dots[id]
    if (!dot) return
    delete board.dots[id]
    dropDotLinks(board, id)
    if (dot.kind === 'shape') {
      for (const child of Object.values(board.dots)) {
        if (child.kind !== 'shape') continue
        if (child.fromId === id) {
          delete child.fromId
          delete child.fromAnchor
        }
        if (child.toId === id) {
          delete child.toId
          delete child.toAnchor
        }
      }
    }
    if (dot.kind === 'canvas') {
      for (const child of Object.values(board.dots)) {
        if (child.kind === 'shape' && child.canvasId === id) {
          delete board.dots[child.id]
          dropDotLinks(board, child.id)
        }
      }
    }
    if (dot.kind === 'doc') {
      for (const child of Object.values(board.dots)) {
        if ((child.kind === 'block' || child.kind === 'span') && child.docId === id) {
          delete board.dots[child.id]
          dropDotLinks(board, child.id)
        }
      }
      deleteDocFragment(this.doc, id)
    }
    if (dot.kind === 'chat') {
      for (const child of Object.values(board.dots)) {
        if (child.kind === 'message' && child.chatId === id) {
          delete board.dots[child.id]
          dropDotLinks(board, child.id)
        }
      }
    }
    this.commit(board, origin)
  }

  linkDots(a: string, b: string): void {
    const board = this.snapshot()
    addLink(board, a, b, this.actor.id, nowMs())
    this.commit(board)
  }

  unlinkDots(a: string, b: string): void {
    const board = this.snapshot()
    removeLink(board, a, b, this.actor.id, nowMs())
    this.commit(board)
  }

  connections(id: string): BoardDot[] {
    const board = this.board
    return linkedIds(board, id)
      .map((linked) => board.dots[linked])
      .filter((dot): dot is BoardDot => Boolean(dot))
  }

  createCanvas(title = 'Canvas'): BoardDot {
    return this.createDot({ id: newDotId(), kind: 'canvas', title })
  }

  applyCanvasOp(op: {
    type: 'upsert-shape' | 'delete-shape'
    canvasId: string
    shape?: Partial<ShapeDot> & {
      id?: string
      shape?: ShapeKind
      fromId?: string | null
      toId?: string | null
      fromAnchor?: ShapeDot['fromAnchor'] | null
      toAnchor?: ShapeDot['toAnchor'] | null
    }
    shapeId?: string
  }): ShapeDot | null {
    if (op.type === 'delete-shape' && op.shapeId) {
      this.deleteDot(op.shapeId, CANVAS_ORIGIN)
      return null
    }
    const shape = op.shape
    if (!shape) throw new Error('shape required')
    const id = shape.id ?? newDotId()
    const existing = this.board.dots[id]
    if (existing && existing.kind === 'shape') {
      const board = this.snapshot()
      const current = board.dots[id]
      if (!current || current.kind !== 'shape') throw new Error('dot not found')
      const next = {
        ...current,
        ...shape,
        id: current.id,
        kind: current.kind,
        boardId: current.boardId,
        lastModifiedBy: this.actor.id,
        lastModifiedAt: nowMs(),
      } as ShapeDot
      if ('fromId' in shape && !shape.fromId) {
        delete next.fromId
        delete next.fromAnchor
      }
      if ('toId' in shape && !shape.toId) {
        delete next.toId
        delete next.toAnchor
      }
      if ('fromAnchor' in shape && !shape.fromAnchor) delete next.fromAnchor
      if ('toAnchor' in shape && !shape.toAnchor) delete next.toAnchor
      board.dots[id] = next
      if (
        shape.x !== undefined ||
        shape.y !== undefined ||
        shape.w !== undefined ||
        shape.h !== undefined ||
        shape.points !== undefined ||
        'fromId' in shape ||
        'toId' in shape ||
        'fromAnchor' in shape ||
        'toAnchor' in shape
      ) {
        this.rebindCanvasArrows(board, op.canvasId)
      }
      this.commit(board, CANVAS_ORIGIN)
      return board.dots[id] as ShapeDot
    }
    return this.createDot(
      {
        id,
        kind: 'shape',
        canvasId: op.canvasId,
        shape: shape.shape ?? 'rect',
        x: shape.x ?? 0,
        y: shape.y ?? 0,
        w: shape.w ?? 120,
        h: shape.h ?? 80,
        points: shape.points,
        text: shape.text,
        stroke: shape.stroke ?? '#f4f4f5',
        fill: shape.fill ?? 'transparent',
        strokeWidth: shape.strokeWidth ?? 2,
        blobHash: shape.blobHash,
        fromId: shape.fromId,
        toId: shape.toId,
        fromAnchor: shape.fromAnchor ?? undefined,
        toAnchor: shape.toAnchor ?? undefined,
      },
      CANVAS_ORIGIN,
    ) as ShapeDot
  }

  cloneShape(
    canvasId: string,
    source: Pick<ShapeDot, 'shape' | 'x' | 'y' | 'w' | 'h' | 'stroke' | 'fill' | 'strokeWidth'> &
      Partial<
        Pick<
          ShapeDot,
          'points' | 'text' | 'blobHash' | 'fromId' | 'toId' | 'fromAnchor' | 'toAnchor'
        >
      >,
    offset = 16,
  ): ShapeDot {
    const points = source.points?.map((value) => value + offset)
    return this.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: {
        shape: source.shape,
        x: source.x + offset,
        y: source.y + offset,
        w: source.w,
        h: source.h,
        points,
        text: source.text,
        stroke: source.stroke,
        fill: source.fill,
        strokeWidth: source.strokeWidth,
        blobHash: source.blobHash,
        fromId: source.fromId,
        toId: source.toId,
        fromAnchor: source.fromAnchor,
        toAnchor: source.toAnchor,
      },
    }) as ShapeDot
  }

  private rebindCanvasArrows(board: BoardDocument, canvasId: string): void {
    const shapes = Object.fromEntries(
      Object.values(board.dots)
        .filter((dot): dot is ShapeDot => dot.kind === 'shape' && dot.canvasId === canvasId)
        .map((item) => [item.id, item]),
    )
    for (const item of Object.values(shapes)) {
      if (!isLinear(item.shape) || (!item.fromId && !item.toId)) continue
      const bound = reboundLinear(item, shapes)
      item.x = bound.x
      item.y = bound.y
      item.w = bound.w
      item.h = bound.h
      item.lastModifiedBy = this.actor.id
      item.lastModifiedAt = nowMs()
    }
  }

  undoCanvas(): void {
    this.canvasUndo?.undo()
    this.emit()
  }

  redoCanvas(): void {
    this.canvasUndo?.redo()
    this.emit()
  }

  canUndoCanvas(): boolean {
    return Boolean(this.canvasUndo?.undoStack.length)
  }

  canRedoCanvas(): boolean {
    return Boolean(this.canvasUndo?.redoStack.length)
  }

  createDoc(title = 'Document'): DocDot {
    const doc = this.createDot({
      id: newDotId(),
      kind: 'doc',
      title,
      content: emptyDocContent(),
    }) as DocDot
    this.applyDocOp({ docId: doc.id, content: doc.content, title })
    seedDocFragment(this.doc, doc.id, doc.content)
    return this.board.dots[doc.id] as DocDot
  }

  applyDocOp(op: { docId: string; content?: unknown; title?: string }): void {
    const board = this.snapshot()
    const doc = board.dots[op.docId]
    if (!doc || doc.kind !== 'doc') throw new Error('doc not found')
    const at = nowMs()
    if (op.content !== undefined) {
      doc.content = op.content
      replaceDocFragment(this.doc, op.docId, op.content)
    }
    if (op.title !== undefined) {
      const next = op.title.trim()
      if (next) doc.title = next
    }
    doc.lastModifiedBy = this.actor.id
    doc.lastModifiedAt = at
    syncDocBlocks(board, op.docId, doc.content, this.actor.id, at)
    extractBlocks(doc.content)
    this.commit(board)
  }

  syncDocSnapshots(): void {
    if (this.syncingDocs) return
    this.syncingDocs = true
    try {
      const board = this.tryBoard()
      if (!board) return
      const at = nowMs()
      const changedDocs: string[] = []
      for (const dot of Object.values(board.dots)) {
        if (dot.kind !== 'doc') continue
        const content = readDocFragment(this.doc, dot.id) ?? dot.content
        const before = JSON.stringify(dot.content)
        dot.content = content
        const blocksBefore = JSON.stringify(
          Object.values(board.dots)
            .filter((item) => item.kind === 'block' && item.docId === dot.id)
            .map((item) => (item.kind === 'block' ? [item.id, item.text, item.blockType] : [])),
        )
        syncDocBlocks(board, dot.id, content, this.actor.id, at)
        extractBlocks(content)
        const blocksAfter = JSON.stringify(
          Object.values(board.dots)
            .filter((item) => item.kind === 'block' && item.docId === dot.id)
            .map((item) => (item.kind === 'block' ? [item.id, item.text, item.blockType] : [])),
        )
        if (JSON.stringify(content) !== before || blocksBefore !== blocksAfter) {
          dot.lastModifiedBy = this.actor.id
          dot.lastModifiedAt = at
          changedDocs.push(dot.id)
        }
      }
      if (changedDocs.length) {
        touchBoard(board, this.actor.id)
        writeDocSnapshotToYDoc(this.doc, board, changedDocs, DOC_SNAPSHOT_ORIGIN)
        this.emit()
      }
    } catch (error) {
      console.error(error)
    } finally {
      this.syncingDocs = false
    }
  }

  linkSpan(opts: {
    docId: string
    blockId: string
    start: number
    end: number
    text: string
    targetId: string
  }): SpanDot {
    const span = this.createDot({
      id: newDotId(),
      kind: 'span',
      docId: opts.docId,
      blockId: opts.blockId,
      start: opts.start,
      end: opts.end,
      text: opts.text,
    }) as SpanDot
    this.linkDots(span.id, opts.targetId)
    this.linkDots(span.id, opts.blockId)
    return span
  }

  async addFile(opts: {
    name: string
    mimeType: string
    bytes: Uint8Array
    title?: string
    description?: string
  }): Promise<FileDot> {
    const hash = await this.putBlob(opts.bytes)
    return this.createDot({
      id: newDotId(),
      kind: 'file',
      name: opts.name,
      mimeType: opts.mimeType,
      size: opts.bytes.byteLength,
      blobHash: hash,
      title: opts.title,
      description: opts.description,
    }) as FileDot
  }

  createChat(title = 'Chat'): ChatDot {
    return this.createDot({ id: newDotId(), kind: 'chat', title }) as ChatDot
  }

  renameChat(chatId: string, title: string): void {
    const next = title.trim()
    if (!next) return
    const chat = this.board.dots[chatId]
    if (!chat || chat.kind !== 'chat' || chat.title === next) return
    this.updateDot(chatId, { title: next })
  }

  async sendMessage(opts: {
    chatId: string
    messageType: MessageType
    text?: string
    bytes?: Uint8Array
    mimeType?: string
    durationMs?: number
    name?: string
  }): Promise<BoardDot> {
    let blobHash: string | undefined
    if (opts.bytes) blobHash = await this.putBlob(opts.bytes)
    return this.createDot({
      id: newDotId(),
      kind: 'message',
      chatId: opts.chatId,
      messageType: opts.messageType,
      text: opts.text,
      blobHash,
      mimeType: opts.mimeType,
      durationMs: opts.durationMs,
      name: opts.name ?? this.actor.name,
      size: opts.bytes?.byteLength,
    })
  }

  checkpoint(label = 'Checkpoint'): HistoryEntry {
    const snapshot = this.tryBoard()
    const entry = makeHistoryEntry(this.actor.id, label)
    if (!snapshot) return entry
    this.history.set(entry.id, cloneBoard(snapshot))
    this.historyIndex = { snapshots: [...this.historyIndex.snapshots, entry] }
    return entry
  }

  revert(snapshotId: string): void {
    const snapshot = this.history.get(snapshotId)
    if (!snapshot) throw new Error('snapshot not found')
    this.commit(cloneBoard(snapshot))
    for (const dot of Object.values(snapshot.dots)) {
      if (dot.kind === 'doc') replaceDocFragment(this.doc, dot.id, dot.content)
    }
    this.checkpoint(`Reverted to ${snapshotId.slice(0, 8)}`)
  }

  diff(fromId: string, toId: string): BoardDiff {
    const from = fromId === 'current' ? this.board : this.history.get(fromId)
    const to = toId === 'current' ? this.board : this.history.get(toId)
    if (!from || !to) throw new Error('snapshot not found')
    return diffBoards(from, to, fromId, toId)
  }

  rename(title: string): void {
    const next = title.trim()
    if (!next) return
    const board = this.snapshot()
    if (board.title === next) return
    board.title = next
    this.commit(board)
  }

  destroy(): void {
    this.canvasUndo?.destroy()
    this.canvasUndo = null
    this.awareness.destroy()
    this.doc.destroy()
    this.listeners.clear()
  }

  private bindDoc(): void {
    this.doc.on('update', (_update: Uint8Array, origin: unknown) => {
      try {
        if (origin !== DOC_SNAPSHOT_ORIGIN) this.syncDocSnapshots()
        this.emit()
      } catch (error) {
        console.error(error)
      }
    })
    this.canvasUndo = new Y.UndoManager([this.doc.getMap('meta'), this.doc.getMap('dots')], {
      trackedOrigins: new Set([CANVAS_ORIGIN]),
      captureTimeout: 0,
    })
  }

  private commit(board: BoardDocument, origin?: unknown): void {
    touchBoard(board, this.actor.id)
    writeBoardToYDoc(this.doc, board, origin)
    this.emit()
  }

  private emit(): void {
    const board = boardFromYDoc(this.doc)
    if (!board) return
    for (const listener of this.listeners) listener(board)
  }
}

export const mergeEngines = (local: BoardEngine, remoteUpdate: Uint8Array): void => {
  local.applyRemoteUpdate(remoteUpdate)
}
