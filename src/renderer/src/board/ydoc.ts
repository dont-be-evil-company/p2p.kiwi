import * as Y from 'yjs'
import { cloneBoard } from '../../../shared/kiwiboard/snapshot'
import { isBoardDocument } from '../../../shared/kiwiboard/schema'
import type { BoardDocument, BoardDot } from '../../../shared/kiwiboard/types'
import { overlayDocFragments, seedBoardDocFragments } from './docFragment'

const META = 'meta'
const DOTS = 'dots'

const writeDot = (map: Y.Map<unknown>, dot: BoardDot): void => {
  const current = map.get(dot.id)
  const target = current instanceof Y.Map ? current : new Y.Map<unknown>()
  if (!(current instanceof Y.Map)) map.set(dot.id, target)
  const keys = new Set(Object.keys(dot))
  for (const key of Array.from(target.keys())) {
    if (!keys.has(key)) target.delete(key)
  }
  for (const [key, value] of Object.entries(dot)) {
    if (key === 'linkedTo') {
      const links = target.get('linkedTo')
      const arr = links instanceof Y.Array ? links : new Y.Array<string>()
      if (!(links instanceof Y.Array)) target.set('linkedTo', arr)
      const current = arr.toArray()
      if (
        current.length === dot.linkedTo.length &&
        current.every((id, index) => id === dot.linkedTo[index])
      ) {
        continue
      }
      arr.delete(0, arr.length)
      arr.push([...dot.linkedTo])
      continue
    }
    if (value === undefined) {
      if (target.has(key)) target.delete(key)
      continue
    }
    const current = target.get(key)
    if (current === value) continue
    if (
      typeof current === 'object' &&
      current !== null &&
      typeof value === 'object' &&
      JSON.stringify(current) === JSON.stringify(value)
    ) {
      continue
    }
    target.set(key, value)
  }
}

const readDot = (value: unknown): BoardDot | null => {
  if (!(value instanceof Y.Map)) return null
  const raw: Record<string, unknown> = {}
  value.forEach((item, key) => {
    if (item instanceof Y.Array) raw[key] = item.toArray()
    else raw[key] = item === null ? undefined : item
  })
  return raw as BoardDot
}

export const boardFromYDoc = (doc: Y.Doc): BoardDocument | null => {
  const meta = doc.getMap(META)
  const dotsMap = doc.getMap(DOTS)
  const dots: Record<string, BoardDot> = {}
  dotsMap.forEach((value, id) => {
    const dot = readDot(value)
    if (dot) dots[id] = dot
  })
  const board = overlayDocFragments(doc, {
    formatVersion: meta.get('formatVersion'),
    boardId: meta.get('boardId'),
    title: meta.get('title'),
    createdBy: meta.get('createdBy'),
    createdAt: meta.get('createdAt'),
    lastModifiedBy: meta.get('lastModifiedBy'),
    lastModifiedAt: meta.get('lastModifiedAt'),
    dots,
  } as BoardDocument)
  if (!isBoardDocument(board)) return null
  return board
}

export const boardIdFromYDoc = (doc: Y.Doc): string | null => {
  const boardId = doc.getMap(META).get('boardId')
  return typeof boardId === 'string' ? boardId : null
}

export const writeDocSnapshotToYDoc = (
  doc: Y.Doc,
  board: BoardDocument,
  docIds: string[],
  origin?: unknown,
): void => {
  const snapshot = cloneBoard(board)
  const scoped = new Set(docIds)
  doc.transact(() => {
    const meta = doc.getMap(META)
    meta.set('lastModifiedBy', snapshot.lastModifiedBy)
    meta.set('lastModifiedAt', snapshot.lastModifiedAt)
    const dotsMap = doc.getMap(DOTS)
    const keep = new Set<string>()
    for (const docId of scoped) {
      const docDot = snapshot.dots[docId]
      if (!docDot) continue
      keep.add(docId)
      writeDot(dotsMap, docDot)
    }
    for (const dot of Object.values(snapshot.dots)) {
      if ((dot.kind !== 'block' && dot.kind !== 'span') || !scoped.has(dot.docId)) continue
      keep.add(dot.id)
      writeDot(dotsMap, dot)
    }
    for (const id of Array.from(dotsMap.keys())) {
      if (keep.has(id)) continue
      const current = readDot(dotsMap.get(id))
      if (!current) continue
      if ((current.kind === 'block' || current.kind === 'span') && scoped.has(current.docId)) {
        dotsMap.delete(id)
      }
    }
  }, origin)
}

export const writeBoardToYDoc = (doc: Y.Doc, board: BoardDocument, origin?: unknown): void => {
  const snapshot = cloneBoard(board)
  doc.transact(() => {
    const meta = doc.getMap(META)
    meta.set('formatVersion', snapshot.formatVersion)
    meta.set('boardId', snapshot.boardId)
    meta.set('title', snapshot.title)
    meta.set('createdBy', snapshot.createdBy)
    meta.set('createdAt', snapshot.createdAt)
    meta.set('lastModifiedBy', snapshot.lastModifiedBy)
    meta.set('lastModifiedAt', snapshot.lastModifiedAt)
    const dotsMap = doc.getMap(DOTS)
    const keep = new Set(Object.keys(snapshot.dots))
    for (const id of dotsMap.keys()) {
      if (!keep.has(id)) dotsMap.delete(id)
    }
    for (const dot of Object.values(snapshot.dots)) writeDot(dotsMap, dot)
  }, origin)
}

export const encodeDoc = (doc: Y.Doc): Uint8Array => Y.encodeStateAsUpdate(doc)

export const encodeStateVector = (doc: Y.Doc): Uint8Array => Y.encodeStateVector(doc)

export const encodeDiff = (doc: Y.Doc, remoteVector: Uint8Array): Uint8Array =>
  Y.encodeStateAsUpdate(doc, remoteVector)

export const applyDocUpdate = (doc: Y.Doc, update: Uint8Array): void => {
  Y.applyUpdate(doc, update, 'remote')
}

export const createBoardDoc = (board: BoardDocument): Y.Doc => {
  const doc = new Y.Doc()
  writeBoardToYDoc(doc, board)
  seedBoardDocFragments(doc, board)
  return doc
}
