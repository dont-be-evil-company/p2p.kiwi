import { KIWI_BOARD_COMMANDS, type KiwiBoardCommand } from '../../../shared/kiwiControl'
import { boardState } from './boardState.svelte'
import type { ShapeDot } from '../../../shared/kiwiboard/types'

const isBoardCommand = (value: string): value is KiwiBoardCommand =>
  (KIWI_BOARD_COMMANDS as readonly string[]).includes(value)

export const runBoardCommand = async (
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> => {
  if (!isBoardCommand(name)) throw new Error('unknown board command')
  if (name !== 'getBoard' && !boardState.engine) throw new Error('no board is open')
  const engine = boardState.engine
  switch (name) {
    case 'getBoard':
      return boardState.board
    case 'rename':
      engine!.rename(String(args.title ?? ''))
      return engine!.board
    case 'createCanvas':
      return engine!.createCanvas(typeof args.title === 'string' ? args.title : undefined)
    case 'createDoc':
      return engine!.createDoc(typeof args.title === 'string' ? args.title : undefined)
    case 'createChat':
      return engine!.createChat(typeof args.title === 'string' ? args.title : undefined)
    case 'applyCanvasOp':
      return engine!.applyCanvasOp(args as Parameters<typeof engine.applyCanvasOp>[0])
    case 'applyDocOp':
      engine!.applyDocOp(args as { docId: string; content: unknown; title?: string })
      return engine!.board.dots[String(args.docId)]
    case 'sendMessage':
      return engine!.sendMessage(args as Parameters<typeof engine.sendMessage>[0])
    case 'linkDots':
      engine!.linkDots(String(args.a), String(args.b))
      return true
    case 'unlinkDots':
      engine!.unlinkDots(String(args.a), String(args.b))
      return true
    case 'deleteDot':
      boardState.deleteDot(String(args.id))
      return true
    case 'updateDot':
      return engine!.updateDot(String(args.id), (args.patch ?? {}) as Record<string, unknown>)
    case 'checkpoint':
      return engine!.checkpoint(typeof args.label === 'string' ? args.label : undefined)
    default:
      throw new Error('unknown board command')
  }
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null)) as T

export const runKiwiCommand = async (
  op: string,
  args: Record<string, unknown> = {},
): Promise<unknown> => {
  if (op === 'boards.list') {
    await boardState.refreshList()
    return plain(boardState.boards)
  }
  if (op === 'boards.open') {
    const boardId = String(args.boardId ?? '')
    await boardState.openBoard(boardId)
    return plain(boardState.board)
  }
  if (op === 'boards.current') {
    return plain(boardState.board)
  }
  if (op === 'boards.command') {
    return plain(
      await runBoardCommand(String(args.name ?? ''), (args.args ?? {}) as Record<string, unknown>),
    )
  }
  if (op === 'boards.cloneShape') {
    if (!boardState.engine) throw new Error('no board is open')
    return plain(boardState.engine.cloneShape(String(args.canvasId), args.shape as ShapeDot))
  }
  throw new Error('unknown command')
}
