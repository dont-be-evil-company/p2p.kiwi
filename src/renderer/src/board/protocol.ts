export type BoardSyncMessage =
  | { t: 'board-hello'; boardId: string; vector: string }
  | { t: 'board-update'; boardId: string; update: string }
  | { t: 'board-awareness'; boardId: string; update: string }
  | { t: 'blob-have'; boardId: string; hashes: string[] }
  | { t: 'blob-need'; boardId: string; hashes: string[] }

export const parseBoardSyncMessage = (value: unknown): BoardSyncMessage | null => {
  if (!value || typeof value !== 'object') return null
  const msg = value as Record<string, unknown>
  if (typeof msg.boardId !== 'string' || typeof msg.t !== 'string') return null
  if (msg.t === 'board-hello' && typeof msg.vector === 'string') {
    return { t: 'board-hello', boardId: msg.boardId, vector: msg.vector }
  }
  if (msg.t === 'board-update' && typeof msg.update === 'string') {
    return { t: 'board-update', boardId: msg.boardId, update: msg.update }
  }
  if (msg.t === 'board-awareness' && typeof msg.update === 'string') {
    return { t: 'board-awareness', boardId: msg.boardId, update: msg.update }
  }
  if (
    (msg.t === 'blob-have' || msg.t === 'blob-need') &&
    Array.isArray(msg.hashes) &&
    msg.hashes.every((hash) => typeof hash === 'string')
  ) {
    return { t: msg.t, boardId: msg.boardId, hashes: msg.hashes as string[] }
  }
  return null
}
