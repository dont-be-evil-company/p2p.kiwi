import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog, app } from 'electron'
import { isBoardDocument, isHistoryIndex } from '../../shared/kiwiboard/schema'
import { cloneBoard, manifestFromBoard } from '../../shared/kiwiboard/snapshot'
import { packKiwiboardZip, unpackKiwiboardZip } from '../../shared/kiwiboard/zip'
import {
  isBlobHash,
  isBoardId,
  type BoardDocument,
  type BoardSummary,
  type HistoryIndex,
} from '../../shared/kiwiboard/types'
import {
  decryptBytes,
  encryptBytes,
  loadOrCreateMasterKey,
  newBoardKey,
  unwrapBoardKey,
  wrapBoardKey,
} from './crypto'

export type StoredBoard = {
  board: BoardDocument
  yjsUpdate: Uint8Array | null
  historyIndex: HistoryIndex
}

const boardsRoot = (): string => join(app.getPath('userData'), 'boards')

const boardDir = (boardId: string): string => {
  if (!isBoardId(boardId)) throw new Error('invalid board id')
  return join(boardsRoot(), boardId)
}

const readEncrypted = async (path: string, key: Buffer): Promise<Buffer> =>
  decryptBytes(key, await readFile(path))

const writeEncrypted = async (path: string, key: Buffer, bytes: Uint8Array): Promise<void> => {
  await writeFile(path, encryptBytes(key, bytes), { mode: 0o600 })
}

const loadBoardKey = async (boardId: string): Promise<Buffer> => {
  const packed = await readFile(join(boardDir(boardId), 'key.bin'))
  return unwrapBoardKey(packed)
}

const ensureBoardDir = async (boardId: string): Promise<Buffer> => {
  const dir = boardDir(boardId)
  await mkdir(join(dir, 'blobs'), { recursive: true, mode: 0o700 })
  await mkdir(join(dir, 'history'), { recursive: true, mode: 0o700 })
  try {
    return await loadBoardKey(boardId)
  } catch {
    const key = newBoardKey()
    await writeFile(join(dir, 'key.bin'), await wrapBoardKey(key), { mode: 0o600 })
    return key
  }
}

export const listBoards = async (): Promise<BoardSummary[]> => {
  await mkdir(boardsRoot(), { recursive: true, mode: 0o700 })
  await loadOrCreateMasterKey()
  const names = await readdir(boardsRoot(), { withFileTypes: true })
  const out: BoardSummary[] = []
  for (const entry of names) {
    if (!entry.isDirectory() || !isBoardId(entry.name)) continue
    try {
      const stored = await loadBoard(entry.name)
      out.push({
        boardId: stored.board.boardId,
        title: stored.board.title,
        createdAt: stored.board.createdAt,
        lastModifiedAt: stored.board.lastModifiedAt,
        lastModifiedBy: stored.board.lastModifiedBy,
      })
    } catch {
      /* skip unreadable boards */
    }
  }
  return out.sort((a, b) => b.lastModifiedAt - a.lastModifiedAt)
}

export const loadBoard = async (boardId: string): Promise<StoredBoard> => {
  const key = await loadBoardKey(boardId)
  const board = JSON.parse(
    (await readEncrypted(join(boardDir(boardId), 'board.bin'), key)).toString('utf8'),
  )
  if (!isBoardDocument(board)) throw new Error('stored board is invalid')
  let yjsUpdate: Uint8Array | null = null
  try {
    yjsUpdate = new Uint8Array(await readEncrypted(join(boardDir(boardId), 'state.bin'), key))
  } catch {
    yjsUpdate = null
  }
  let historyIndex: HistoryIndex = { snapshots: [] }
  try {
    const parsed = JSON.parse(
      (await readEncrypted(join(boardDir(boardId), 'history', 'index.bin'), key)).toString('utf8'),
    )
    if (isHistoryIndex(parsed)) historyIndex = parsed
  } catch {
    historyIndex = { snapshots: [] }
  }
  return { board, yjsUpdate, historyIndex }
}

export const saveBoard = async (opts: {
  board: BoardDocument
  yjsUpdate?: Uint8Array | null
  historyIndex?: HistoryIndex
}): Promise<void> => {
  if (!isBoardDocument(opts.board)) throw new Error('invalid board')
  const key = await ensureBoardDir(opts.board.boardId)
  const dir = boardDir(opts.board.boardId)
  await writeEncrypted(join(dir, 'board.bin'), key, Buffer.from(JSON.stringify(opts.board)))
  await writeEncrypted(
    join(dir, 'manifest.bin'),
    key,
    Buffer.from(JSON.stringify(manifestFromBoard(opts.board))),
  )
  if (opts.yjsUpdate) await writeEncrypted(join(dir, 'state.bin'), key, opts.yjsUpdate)
  if (opts.historyIndex) {
    await writeEncrypted(
      join(dir, 'history', 'index.bin'),
      key,
      Buffer.from(JSON.stringify(opts.historyIndex)),
    )
  }
}

export const deleteBoard = async (boardId: string): Promise<void> => {
  await rm(boardDir(boardId), { recursive: true, force: true })
}

export const writeBlob = async (
  boardId: string,
  hash: string,
  bytes: Uint8Array,
): Promise<void> => {
  if (!isBlobHash(hash)) throw new Error('invalid blob hash')
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== hash) throw new Error('blob hash mismatch')
  const key = await ensureBoardDir(boardId)
  await writeEncrypted(join(boardDir(boardId), 'blobs', `${hash}.bin`), key, bytes)
}

export const readBlob = async (boardId: string, hash: string): Promise<Uint8Array | null> => {
  if (!isBlobHash(hash)) return null
  try {
    const key = await loadBoardKey(boardId)
    return new Uint8Array(await readEncrypted(join(boardDir(boardId), 'blobs', `${hash}.bin`), key))
  } catch {
    return null
  }
}

export const writeHistorySnapshot = async (
  boardId: string,
  snapshotId: string,
  board: BoardDocument,
): Promise<void> => {
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(snapshotId)) throw new Error('invalid snapshot id')
  const key = await ensureBoardDir(boardId)
  await writeEncrypted(
    join(boardDir(boardId), 'history', `${snapshotId}.bin`),
    key,
    Buffer.from(JSON.stringify(board)),
  )
}

export const readHistorySnapshot = async (
  boardId: string,
  snapshotId: string,
): Promise<BoardDocument | null> => {
  try {
    const key = await loadBoardKey(boardId)
    const parsed = JSON.parse(
      (await readEncrypted(join(boardDir(boardId), 'history', `${snapshotId}.bin`), key)).toString(
        'utf8',
      ),
    )
    return isBoardDocument(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const exportBoardZip = async (boardId: string): Promise<string | null> => {
  const stored = await loadBoard(boardId)
  const blobs: Record<string, Uint8Array> = {}
  try {
    const names = await readdir(join(boardDir(boardId), 'blobs'))
    for (const name of names) {
      if (!name.endsWith('.bin')) continue
      const hash = name.slice(0, -4)
      const bytes = await readBlob(boardId, hash)
      if (bytes) blobs[hash] = bytes
    }
  } catch {
    /* no blobs yet */
  }
  const history: Record<string, BoardDocument> = {}
  for (const entry of stored.historyIndex.snapshots) {
    const snapshot = await readHistorySnapshot(boardId, entry.id)
    if (snapshot) history[entry.id] = snapshot
  }
  const zip = packKiwiboardZip({
    board: stored.board,
    blobs,
    historyIndex: stored.historyIndex,
    history,
  })
  const picked = await dialog.showSaveDialog({
    defaultPath: `${stored.board.title.replace(/[^\w.-]+/g, '_') || 'board'}.kiwiboard.zip`,
    filters: [{ name: 'Kiwi Board', extensions: ['kiwiboard.zip', 'zip'] }],
  })
  if (picked.canceled || !picked.filePath) return null
  await writeFile(picked.filePath, zip)
  return picked.filePath
}

export const importBoardZip = async (actorId: string): Promise<BoardSummary | null> => {
  const picked = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Kiwi Board', extensions: ['zip'] }],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  const packed = unpackKiwiboardZip(new Uint8Array(await readFile(picked.filePaths[0])))
  const board = cloneBoard(packed.board)
  const newId = createHash('sha256')
    .update(`${board.boardId}:${Date.now()}:${actorId}`)
    .digest('hex')
    .slice(0, 32)
  board.boardId = newId
  for (const dot of Object.values(board.dots)) dot.boardId = newId
  await saveBoard({ board, historyIndex: packed.historyIndex })
  for (const [hash, bytes] of Object.entries(packed.blobs)) {
    await writeBlob(newId, hash, bytes)
  }
  for (const [id, snapshot] of Object.entries(packed.history)) {
    const copy = cloneBoard(snapshot)
    copy.boardId = newId
    for (const dot of Object.values(copy.dots)) dot.boardId = newId
    await writeHistorySnapshot(newId, id, copy)
  }
  return {
    boardId: board.boardId,
    title: board.title,
    createdAt: board.createdAt,
    lastModifiedAt: board.lastModifiedAt,
    lastModifiedBy: board.lastModifiedBy,
  }
}
