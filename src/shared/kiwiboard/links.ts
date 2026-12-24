import type { BoardDocument, BoardDot } from './types'

const unique = (ids: string[]): string[] => [...new Set(ids.filter(Boolean))]

export const linkedIds = (board: BoardDocument, dotId: string): string[] => {
  const self = board.dots[dotId]
  if (!self) return []
  const outgoing = self.linkedTo
  const incoming = Object.values(board.dots)
    .filter((dot) => dot.linkedTo.includes(dotId))
    .map((dot) => dot.id)
  return unique([...outgoing, ...incoming]).filter((id) => id !== dotId && board.dots[id])
}

export const isLinked = (board: BoardDocument, dotId: string): boolean =>
  linkedIds(board, dotId).length > 0

export const addLink = (
  board: BoardDocument,
  a: string,
  b: string,
  actor: string,
  at: number,
): void => {
  if (a === b) return
  const left = board.dots[a]
  const right = board.dots[b]
  if (!left || !right) return
  if (!left.linkedTo.includes(b)) left.linkedTo = unique([...left.linkedTo, b])
  if (!right.linkedTo.includes(a)) right.linkedTo = unique([...right.linkedTo, a])
  touch(left, actor, at)
  touch(right, actor, at)
}

export const removeLink = (
  board: BoardDocument,
  a: string,
  b: string,
  actor: string,
  at: number,
): void => {
  const left = board.dots[a]
  const right = board.dots[b]
  if (left) {
    left.linkedTo = left.linkedTo.filter((id) => id !== b)
    touch(left, actor, at)
  }
  if (right) {
    right.linkedTo = right.linkedTo.filter((id) => id !== a)
    touch(right, actor, at)
  }
}

export const dropDotLinks = (board: BoardDocument, dotId: string): void => {
  for (const dot of Object.values(board.dots)) {
    if (dot.linkedTo.includes(dotId)) {
      dot.linkedTo = dot.linkedTo.filter((id) => id !== dotId)
    }
  }
}

const touch = (dot: BoardDot, actor: string, at: number): void => {
  dot.lastModifiedBy = actor
  dot.lastModifiedAt = at
}
