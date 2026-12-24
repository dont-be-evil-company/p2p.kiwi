import type { BoardDiff, BoardDocument, BoardDot, BoardManifest, HistoryEntry } from './types'
import { KIWIBOARD_FORMAT_VERSION } from './types'
import { newDotId, nowMs } from './ids'

export const cloneBoard = (board: BoardDocument): BoardDocument =>
  JSON.parse(JSON.stringify(board)) as BoardDocument

export const manifestFromBoard = (board: BoardDocument): BoardManifest => ({
  formatVersion: KIWIBOARD_FORMAT_VERSION,
  boardId: board.boardId,
  title: board.title,
  createdBy: board.createdBy,
  createdAt: board.createdAt,
  lastModifiedBy: board.lastModifiedBy,
  lastModifiedAt: board.lastModifiedAt,
})

const collectDocBlobHashes = (value: unknown, hashes: Set<string>): void => {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectDocBlobHashes(item, hashes)
    return
  }
  const node = value as { attrs?: { blobHash?: unknown }; content?: unknown }
  if (typeof node.attrs?.blobHash === 'string' && /^[a-f0-9]{64}$/.test(node.attrs.blobHash)) {
    hashes.add(node.attrs.blobHash)
  }
  collectDocBlobHashes(node.content, hashes)
}

export const referencedBlobHashes = (board: BoardDocument): string[] => {
  const hashes = new Set<string>()
  for (const dot of Object.values(board.dots)) {
    if (dot.kind === 'file') {
      hashes.add(dot.blobHash)
      for (const hash of dot.conflictHashes ?? []) hashes.add(hash)
    }
    if ((dot.kind === 'shape' || dot.kind === 'message') && dot.blobHash) hashes.add(dot.blobHash)
    if (dot.kind === 'doc') collectDocBlobHashes(dot.content, hashes)
  }
  return [...hashes]
}

const comparable = (dot: BoardDot): Record<string, unknown> => {
  const { lastModifiedAt: _a, lastModifiedBy: _b, ...rest } = dot
  return rest
}

export const diffBoards = (
  from: BoardDocument,
  to: BoardDocument,
  fromId = 'from',
  toId = 'to',
): BoardDiff => {
  const changes: BoardDiff['changes'] = []
  if (from.title !== to.title) {
    changes.push({ id: to.boardId, kind: 'board', change: 'changed', fields: ['title'] })
  }
  const ids = new Set([...Object.keys(from.dots), ...Object.keys(to.dots)])
  for (const id of ids) {
    const left = from.dots[id]
    const right = to.dots[id]
    if (!left && right) {
      changes.push({ id, kind: right.kind, change: 'added' })
      continue
    }
    if (left && !right) {
      changes.push({ id, kind: left.kind, change: 'removed' })
      continue
    }
    if (!left || !right) continue
    const a = comparable(left)
    const b = comparable(right)
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
      (field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]),
    )
    if (fields.length > 0) changes.push({ id, kind: right.kind, change: 'changed', fields })
  }
  return { fromId, toId, changes }
}

export const makeHistoryEntry = (actor: string, label: string, at = nowMs()): HistoryEntry => ({
  id: newDotId(),
  at,
  by: actor,
  label,
})

export const touchBoard = (board: BoardDocument, actor: string, at = nowMs()): void => {
  board.lastModifiedBy = actor
  board.lastModifiedAt = at
}
