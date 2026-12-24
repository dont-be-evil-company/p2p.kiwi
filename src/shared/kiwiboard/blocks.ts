import type { BlockDot, BlockType, BoardDocument } from './types'
import { newDotId } from './ids'

type TipTapNode = {
  type?: string
  attrs?: { id?: string; level?: number | string }
  text?: string
  content?: TipTapNode[]
}

const headingLevel = (value: unknown): number | undefined => {
  const level = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(level) ? level : undefined
}

const textOf = (node: TipTapNode | undefined): string => {
  if (!node) return ''
  if (typeof node.text === 'string') return node.text
  return (node.content ?? []).map(textOf).join('')
}

const blockTypeOf = (type: string | undefined): BlockType | null => {
  if (type === 'heading') return 'heading'
  if (type === 'paragraph') return 'paragraph'
  if (type === 'listItem' || type === 'taskItem') return 'listItem'
  return null
}

export const extractBlocks = (
  content: unknown,
): Array<{ id: string; blockType: BlockType; level?: number; text: string }> => {
  const out: Array<{ id: string; blockType: BlockType; level?: number; text: string }> = []
  const walk = (node: TipTapNode | undefined): void => {
    if (!node) return
    const blockType = blockTypeOf(node.type)
    if (blockType) {
      const id = typeof node.attrs?.id === 'string' && node.attrs.id ? node.attrs.id : newDotId()
      if (!node.attrs) node.attrs = {}
      node.attrs.id = id
      out.push({
        id,
        blockType,
        level: blockType === 'heading' ? headingLevel(node.attrs.level) : undefined,
        text: textOf(node),
      })
    }
    for (const child of node.content ?? []) walk(child)
  }
  walk(content as TipTapNode)
  return out
}

export const syncDocBlocks = (
  board: BoardDocument,
  docId: string,
  content: unknown,
  actor: string,
  at: number,
): void => {
  const extracted = extractBlocks(content)
  const keep = new Set(extracted.map((block) => block.id))
  for (const dot of Object.values(board.dots)) {
    if (dot.kind === 'block' && dot.docId === docId && !keep.has(dot.id)) {
      delete board.dots[dot.id]
    }
    if (dot.kind === 'span' && dot.docId === docId && !keep.has(dot.blockId)) {
      delete board.dots[dot.id]
    }
  }
  for (const block of extracted) {
    const existing = board.dots[block.id]
    if (existing && existing.kind === 'block') {
      existing.blockType = block.blockType
      existing.level = block.level
      existing.text = block.text
      existing.lastModifiedBy = actor
      existing.lastModifiedAt = at
      continue
    }
    const next: BlockDot = {
      id: block.id,
      kind: 'block',
      boardId: board.boardId,
      docId,
      blockType: block.blockType,
      level: block.level,
      text: block.text,
      createdBy: actor,
      createdAt: at,
      lastModifiedBy: actor,
      lastModifiedAt: at,
      linkedTo: [],
    }
    board.dots[block.id] = next
  }
}
