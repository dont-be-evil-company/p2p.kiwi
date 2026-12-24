import { describe, expect, it } from 'vitest'
import { createCatchupBoard, createDefaultBoard } from './defaults'
import { addLink, linkedIds } from './links'
import { isBoardDocument } from './schema'
import { diffBoards } from './snapshot'
import { packKiwiboardZip, unpackKiwiboardZip } from './zip'

const actor = { id: 'alice', name: 'Alice' }

describe('kiwiboard format', () => {
  it('creates a default board that validates', () => {
    const board = createDefaultBoard({ boardId: 'boardtestid01', title: 'Test', actor })
    expect(isBoardDocument(board)).toBe(true)
    expect(Object.values(board.dots).some((dot) => dot.kind === 'canvas')).toBe(true)
    expect(Object.values(board.dots).some((dot) => dot.kind === 'doc')).toBe(true)
    expect(Object.values(board.dots).some((dot) => dot.kind === 'chat')).toBe(true)
  })

  it('keeps links bidirectional', () => {
    const board = createDefaultBoard({ boardId: 'boardtestid01', title: 'Test', actor })
    const ids = Object.keys(board.dots)
    addLink(board, ids[0], ids[1], actor.id, Date.now())
    expect(linkedIds(board, ids[0])).toContain(ids[1])
    expect(linkedIds(board, ids[1])).toContain(ids[0])
  })

  it('round-trips a zip archive', () => {
    const board = createDefaultBoard({ boardId: 'boardtestid01', title: 'Test', actor })
    const packed = packKiwiboardZip({
      board,
      blobs: {},
      historyIndex: { snapshots: [] },
      history: {},
    })
    const unpacked = unpackKiwiboardZip(packed)
    expect(unpacked.board.boardId).toBe(board.boardId)
    expect(unpacked.board.title).toBe('Test')
  })

  it('creates an empty catch-up board that validates', () => {
    const board = createCatchupBoard({ boardId: 'boardtestid01', title: 'Catch up', actor })
    expect(isBoardDocument(board)).toBe(true)
    expect(Object.keys(board.dots)).toHaveLength(0)
  })

  it('diffs added dots', () => {
    const a = createDefaultBoard({ boardId: 'boardtestid01', title: 'A', actor })
    const b = structuredClone(a)
    b.dots.extra = {
      ...Object.values(a.dots)[0],
      id: 'extra',
      kind: 'canvas',
      title: 'Other',
    }
    const diff = diffBoards(a, b)
    expect(diff.changes.some((change) => change.id === 'extra' && change.change === 'added')).toBe(
      true,
    )
  })
})
