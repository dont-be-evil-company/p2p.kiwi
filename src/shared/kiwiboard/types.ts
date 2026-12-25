export const KIWIBOARD_FORMAT_VERSION = 1 as const
export const KIWIBOARD_EXTENSION = '.kiwiboard.zip'

export const DOT_KINDS = [
  'canvas',
  'shape',
  'doc',
  'block',
  'span',
  'file',
  'chat',
  'message',
] as const

export type DotKind = (typeof DOT_KINDS)[number]

export const SHAPE_KINDS = [
  'rect',
  'ellipse',
  'diamond',
  'line',
  'arrow',
  'freehand',
  'text',
  'image',
] as const

export type ShapeKind = (typeof SHAPE_KINDS)[number]

export const BLOCK_TYPES = ['paragraph', 'heading', 'listItem'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]

export const MESSAGE_TYPES = ['text', 'image', 'voice', 'video'] as const
export type MessageType = (typeof MESSAGE_TYPES)[number]

export type DotMeta = {
  id: string
  kind: DotKind
  boardId: string
  createdBy: string
  createdAt: number
  lastModifiedBy: string
  lastModifiedAt: number
  linkedTo: string[]
  title?: string
  description?: string
}

export type CanvasDot = DotMeta & {
  kind: 'canvas'
  title: string
}

export type ShapeDot = DotMeta & {
  kind: 'shape'
  canvasId: string
  shape: ShapeKind
  x: number
  y: number
  w: number
  h: number
  points?: number[]
  text?: string
  stroke: string
  fill: string
  strokeWidth: number
  blobHash?: string
  fromId?: string
  toId?: string
  fromAnchor?: { nx: number; ny: number }
  toAnchor?: { nx: number; ny: number }
}

export type DocDot = DotMeta & {
  kind: 'doc'
  title: string
  content: unknown
}

export type BlockDot = DotMeta & {
  kind: 'block'
  docId: string
  blockType: BlockType
  level?: number
  text: string
}

export type SpanDot = DotMeta & {
  kind: 'span'
  docId: string
  blockId: string
  start: number
  end: number
  text: string
}

export type FileDot = DotMeta & {
  kind: 'file'
  name: string
  mimeType: string
  size: number
  blobHash: string
  title?: string
  description?: string
  conflictHashes?: string[]
}

export type ChatDot = DotMeta & {
  kind: 'chat'
  title: string
}

export type MessageDot = DotMeta & {
  kind: 'message'
  chatId: string
  messageType: MessageType
  text?: string
  blobHash?: string
  mimeType?: string
  durationMs?: number
  name?: string
  size?: number
}

export type BoardDot =
  | CanvasDot
  | ShapeDot
  | DocDot
  | BlockDot
  | SpanDot
  | FileDot
  | ChatDot
  | MessageDot

export type BoardDocument = {
  formatVersion: typeof KIWIBOARD_FORMAT_VERSION
  boardId: string
  title: string
  createdBy: string
  createdAt: number
  lastModifiedBy: string
  lastModifiedAt: number
  dots: Record<string, BoardDot>
}

export type BoardManifest = {
  formatVersion: typeof KIWIBOARD_FORMAT_VERSION
  boardId: string
  title: string
  createdBy: string
  createdAt: number
  lastModifiedBy: string
  lastModifiedAt: number
}

export type HistoryEntry = {
  id: string
  at: number
  by: string
  label: string
}

export type HistoryIndex = {
  snapshots: HistoryEntry[]
}

export type BoardSummary = {
  boardId: string
  title: string
  createdAt: number
  lastModifiedAt: number
  lastModifiedBy: string
}

export type Actor = {
  id: string
  name: string
  color?: string
  foregroundColor?: string
}

export type BoardDiffChange = {
  id: string
  kind: DotKind | 'board'
  change: 'added' | 'removed' | 'changed'
  fields?: string[]
}

export type BoardDiff = {
  fromId: string
  toId: string
  changes: BoardDiffChange[]
}

export const isDotKind = (value: unknown): value is DotKind =>
  typeof value === 'string' && (DOT_KINDS as readonly string[]).includes(value)

export const isBoardId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(value)

export const isBlobHash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
