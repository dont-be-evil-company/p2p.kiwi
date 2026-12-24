import { isBoardDocument } from '../../../shared/kiwiboard/schema'
import type { BoardDocument, BoardSummary, HistoryIndex } from '../../../shared/kiwiboard/types'
import type { BoardEngine } from './engine'
import { notifyBoardBlobs } from './blobEvents'

const api = () => window.KiwiApi.boards

export const listLocalBoards = async (): Promise<BoardSummary[]> => (await api()?.list()) ?? []

export const persistEngine = async (engine: BoardEngine): Promise<void> => {
  const boards = api()
  if (!boards) return
  const board = engine.tryBoard()
  if (!board) return
  await boards.save({
    board,
    yjsUpdate: engine.encodeUpdate(),
    historyIndex: engine.historyIndex,
  })
  for (const [hash, bytes] of engine.blobs) {
    await boards.writeBlob(board.boardId, hash, bytes)
  }
  for (const [id, snapshot] of engine.history) {
    await boards.writeHistory(board.boardId, id, snapshot)
  }
}

export const loadEngineBoard = async (
  engine: BoardEngine,
  boardId: string,
): Promise<BoardDocument | null> => {
  const boards = api()
  if (!boards) return null
  const stored = await boards.load(boardId)
  if (!stored || !isBoardDocument(stored.board)) return null
  engine.loadBoard(stored.board, undefined, stored.yjsUpdate)
  engine.historyIndex = stored.historyIndex ?? { snapshots: [] }
  for (const entry of engine.historyIndex.snapshots) {
    const snapshot = await boards.readHistory(boardId, entry.id)
    if (isBoardDocument(snapshot)) engine.history.set(entry.id, snapshot)
  }
  for (const hash of engine.missingBlobHashes()) {
    const bytes = await boards.readBlob(boardId, hash)
    if (bytes) engine.blobs.set(hash, bytes)
  }
  notifyBoardBlobs()
  return engine.snapshot()
}

export const loadHistoryIndex = (index: HistoryIndex | undefined): HistoryIndex =>
  index ?? { snapshots: [] }
