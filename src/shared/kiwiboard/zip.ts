import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { isBoardDocument, isBoardManifest, isHistoryIndex, KIWIBOARD_JSON_SCHEMA } from './schema'
import { cloneBoard, manifestFromBoard } from './snapshot'
import type { BoardDocument, HistoryIndex } from './types'
import { isBlobHash } from './types'

export type PackedBoard = {
  board: BoardDocument
  blobs: Record<string, Uint8Array>
  historyIndex: HistoryIndex
  history: Record<string, BoardDocument>
}

const jsonBytes = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 2)}\n`)

const parseJson = (bytes: Uint8Array): unknown => JSON.parse(strFromU8(bytes)) as unknown

export const packKiwiboardZip = (packed: PackedBoard): Uint8Array => {
  const files: Record<string, Uint8Array> = {
    'manifest.json': jsonBytes(manifestFromBoard(packed.board)),
    'board.json': jsonBytes(packed.board),
    'history/index.json': jsonBytes(packed.historyIndex),
    'schema/kiwiboard.schema.json': jsonBytes(KIWIBOARD_JSON_SCHEMA),
  }
  for (const [hash, bytes] of Object.entries(packed.blobs)) {
    if (!isBlobHash(hash)) throw new Error('invalid blob hash')
    files[`blobs/${hash}`] = bytes
  }
  for (const [id, snapshot] of Object.entries(packed.history)) {
    files[`history/${id}.json`] = jsonBytes(snapshot)
  }
  return zipSync(files, { level: 6 })
}

export const unpackKiwiboardZip = (bytes: Uint8Array): PackedBoard => {
  const files = unzipSync(bytes)
  const manifestRaw = files['manifest.json']
  const boardRaw = files['board.json']
  if (!manifestRaw || !boardRaw) throw new Error('kiwiboard zip is missing manifest or board')
  const manifest = parseJson(manifestRaw)
  const board = parseJson(boardRaw)
  if (!isBoardManifest(manifest) || !isBoardDocument(board)) {
    throw new Error('kiwiboard zip has an invalid board document')
  }
  if (manifest.boardId !== board.boardId) throw new Error('manifest board id mismatch')
  const blobs: Record<string, Uint8Array> = {}
  const history: Record<string, BoardDocument> = {}
  for (const [name, content] of Object.entries(files)) {
    if (name.startsWith('blobs/')) {
      const hash = name.slice('blobs/'.length)
      if (!isBlobHash(hash)) throw new Error('invalid blob name')
      blobs[hash] = content
    }
    if (name.startsWith('history/') && name.endsWith('.json') && name !== 'history/index.json') {
      const id = name.slice('history/'.length, -'.json'.length)
      const snapshot = parseJson(content)
      if (!isBoardDocument(snapshot)) throw new Error('invalid history snapshot')
      history[id] = snapshot
    }
  }
  const indexRaw = files['history/index.json']
  const historyIndex = indexRaw ? parseJson(indexRaw) : { snapshots: [] }
  if (!isHistoryIndex(historyIndex)) throw new Error('invalid history index')
  return { board: cloneBoard(board), blobs, historyIndex, history }
}
