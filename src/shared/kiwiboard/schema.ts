import {
  BLOCK_TYPES,
  DOT_KINDS,
  KIWIBOARD_FORMAT_VERSION,
  MESSAGE_TYPES,
  SHAPE_KINDS,
  isBlobHash,
  isBoardId,
  isDotKind,
  type BoardDocument,
  type BoardDot,
  type BoardManifest,
  type HistoryIndex,
} from './types'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString)

const isAnchor = (value: unknown): boolean =>
  isRecord(value) && isNumber(value.nx) && isNumber(value.ny)

const hasMeta = (value: Record<string, unknown>, boardId: string): boolean =>
  isString(value.id) &&
  isDotKind(value.kind) &&
  value.boardId === boardId &&
  isString(value.createdBy) &&
  isNumber(value.createdAt) &&
  isString(value.lastModifiedBy) &&
  isNumber(value.lastModifiedAt) &&
  isStringArray(value.linkedTo) &&
  (value.title === undefined || isString(value.title)) &&
  (value.description === undefined || isString(value.description))

export const isBoardDot = (value: unknown, boardId: string): value is BoardDot => {
  if (!isRecord(value) || !hasMeta(value, boardId)) return false
  switch (value.kind) {
    case 'canvas':
      return isString(value.title)
    case 'shape':
      return (
        isString(value.canvasId) &&
        typeof value.shape === 'string' &&
        (SHAPE_KINDS as readonly string[]).includes(value.shape) &&
        isNumber(value.x) &&
        isNumber(value.y) &&
        isNumber(value.w) &&
        isNumber(value.h) &&
        isString(value.stroke) &&
        isString(value.fill) &&
        isNumber(value.strokeWidth) &&
        (value.points === undefined ||
          (Array.isArray(value.points) && value.points.every(isNumber))) &&
        (value.text === undefined || isString(value.text)) &&
        (value.blobHash === undefined || isBlobHash(value.blobHash)) &&
        (value.fromId === undefined || isString(value.fromId)) &&
        (value.toId === undefined || isString(value.toId)) &&
        (value.fromAnchor === undefined || isAnchor(value.fromAnchor)) &&
        (value.toAnchor === undefined || isAnchor(value.toAnchor))
      )
    case 'doc':
      return isString(value.title) && value.content !== undefined
    case 'block':
      return (
        isString(value.docId) &&
        typeof value.blockType === 'string' &&
        (BLOCK_TYPES as readonly string[]).includes(value.blockType) &&
        isString(value.text) &&
        (value.level === undefined || isNumber(value.level))
      )
    case 'span':
      return (
        isString(value.docId) &&
        isString(value.blockId) &&
        isNumber(value.start) &&
        isNumber(value.end) &&
        isString(value.text)
      )
    case 'file':
      return (
        isString(value.name) &&
        isString(value.mimeType) &&
        isNumber(value.size) &&
        isBlobHash(value.blobHash) &&
        (value.title === undefined || isString(value.title)) &&
        (value.description === undefined || isString(value.description)) &&
        (value.conflictHashes === undefined ||
          (Array.isArray(value.conflictHashes) && value.conflictHashes.every(isBlobHash)))
      )
    case 'chat':
      return isString(value.title)
    case 'message':
      return (
        isString(value.chatId) &&
        typeof value.messageType === 'string' &&
        (MESSAGE_TYPES as readonly string[]).includes(value.messageType) &&
        (value.text === undefined || isString(value.text)) &&
        (value.blobHash === undefined || isBlobHash(value.blobHash)) &&
        (value.mimeType === undefined || isString(value.mimeType)) &&
        (value.durationMs === undefined || isNumber(value.durationMs)) &&
        (value.name === undefined || isString(value.name)) &&
        (value.size === undefined || isNumber(value.size))
      )
    default:
      return false
  }
}

export const isBoardDocument = (value: unknown): value is BoardDocument => {
  if (!isRecord(value)) return false
  if (value.formatVersion !== KIWIBOARD_FORMAT_VERSION) return false
  if (!isBoardId(value.boardId) || !isString(value.title)) return false
  if (!isString(value.createdBy) || !isNumber(value.createdAt)) return false
  if (!isString(value.lastModifiedBy) || !isNumber(value.lastModifiedAt)) return false
  if (!isRecord(value.dots)) return false
  return Object.entries(value.dots).every(
    ([id, dot]) => isBoardDot(dot, value.boardId as string) && (dot as BoardDot).id === id,
  )
}

export const isBoardManifest = (value: unknown): value is BoardManifest => {
  if (!isRecord(value)) return false
  return (
    value.formatVersion === KIWIBOARD_FORMAT_VERSION &&
    isBoardId(value.boardId) &&
    isString(value.title) &&
    isString(value.createdBy) &&
    isNumber(value.createdAt) &&
    isString(value.lastModifiedBy) &&
    isNumber(value.lastModifiedAt)
  )
}

export const isHistoryIndex = (value: unknown): value is HistoryIndex => {
  if (!isRecord(value) || !Array.isArray(value.snapshots)) return false
  return value.snapshots.every(
    (entry) =>
      isRecord(entry) &&
      isString(entry.id) &&
      isNumber(entry.at) &&
      isString(entry.by) &&
      isString(entry.label),
  )
}

export const KIWIBOARD_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://p2p.kiwi/schemas/kiwiboard.schema.json',
  title: 'Kiwi Board',
  type: 'object',
  required: [
    'formatVersion',
    'boardId',
    'title',
    'createdBy',
    'createdAt',
    'lastModifiedBy',
    'lastModifiedAt',
    'dots',
  ],
  properties: {
    formatVersion: { const: KIWIBOARD_FORMAT_VERSION },
    boardId: { type: 'string' },
    title: { type: 'string' },
    createdBy: { type: 'string' },
    createdAt: { type: 'number' },
    lastModifiedBy: { type: 'string' },
    lastModifiedAt: { type: 'number' },
    dots: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: [
          'id',
          'kind',
          'boardId',
          'createdBy',
          'createdAt',
          'lastModifiedBy',
          'lastModifiedAt',
          'linkedTo',
        ],
        properties: {
          kind: { enum: [...DOT_KINDS] },
          linkedTo: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
} as const
