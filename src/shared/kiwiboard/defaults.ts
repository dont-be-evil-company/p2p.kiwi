import { newDotId, nowMs } from './ids'
import type { Actor, BoardDocument, BoardDot, CanvasDot, ChatDot, DocDot, FileDot } from './types'
import { KIWIBOARD_FORMAT_VERSION } from './types'

const meta = (
  boardId: string,
  actor: Actor,
  at: number,
): Pick<
  BoardDot,
  'boardId' | 'createdBy' | 'createdAt' | 'lastModifiedBy' | 'lastModifiedAt' | 'linkedTo'
> => ({
  boardId,
  createdBy: actor.id,
  createdAt: at,
  lastModifiedBy: actor.id,
  lastModifiedAt: at,
  linkedTo: [],
})

export const emptyDocContent = (): unknown => ({
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1, id: newDotId() },
      content: [{ type: 'text', text: 'Untitled' }],
    },
    {
      type: 'paragraph',
      attrs: { id: newDotId() },
    },
  ],
})

export const createDefaultBoard = (opts: {
  boardId: string
  title: string
  actor: Actor
  at?: number
}): BoardDocument => {
  const at = opts.at ?? nowMs()
  const canvasId = newDotId()
  const docId = newDotId()
  const chatId = newDotId()
  const canvas: CanvasDot = {
    ...meta(opts.boardId, opts.actor, at),
    id: canvasId,
    kind: 'canvas',
    title: 'Canvas',
  }
  const doc: DocDot = {
    ...meta(opts.boardId, opts.actor, at),
    id: docId,
    kind: 'doc',
    title: 'Document',
    content: emptyDocContent(),
  }
  const chat: ChatDot = {
    ...meta(opts.boardId, opts.actor, at),
    id: chatId,
    kind: 'chat',
    title: 'Chat',
  }
  return {
    formatVersion: KIWIBOARD_FORMAT_VERSION,
    boardId: opts.boardId,
    title: opts.title,
    createdBy: opts.actor.id,
    createdAt: at,
    lastModifiedBy: opts.actor.id,
    lastModifiedAt: at,
    dots: {
      [canvasId]: canvas,
      [docId]: doc,
      [chatId]: chat,
    },
  }
}

export const createCatchupBoard = (opts: {
  boardId: string
  title: string
  actor: Actor
  at?: number
}): BoardDocument => {
  const at = opts.at ?? nowMs()
  return {
    formatVersion: KIWIBOARD_FORMAT_VERSION,
    boardId: opts.boardId,
    title: opts.title,
    createdBy: opts.actor.id,
    createdAt: at,
    lastModifiedBy: opts.actor.id,
    lastModifiedAt: at,
    dots: {},
  }
}

export const fileLibraryDots = (board: BoardDocument): FileDot[] =>
  Object.values(board.dots).filter((dot): dot is FileDot => dot.kind === 'file')
