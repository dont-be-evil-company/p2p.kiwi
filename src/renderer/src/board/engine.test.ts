import { beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { createCatchupBoard, createDefaultBoard } from '../../../shared/kiwiboard/defaults'
import { loadDocTiptap } from './docFragment'
import { BoardEngine } from './engine'

beforeAll(async () => {
  await loadDocTiptap()
})

const actor = { id: 'alice', name: 'Alice' }

describe('BoardEngine', () => {
  it('links dots and reports connections both ways', () => {
    const engine = new BoardEngine(actor)
    const canvas = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!
    const chat = Object.values(engine.board.dots).find((dot) => dot.kind === 'chat')!
    engine.linkDots(canvas.id, chat.id)
    expect(engine.connections(canvas.id).map((dot) => dot.id)).toContain(chat.id)
    expect(engine.connections(chat.id).map((dot) => dot.id)).toContain(canvas.id)
    engine.destroy()
  })

  it('merges divergent offline edits', () => {
    const start = createDefaultBoard({ boardId: 'boardtestid01', title: 'Shared', actor })
    const alice = new BoardEngine(actor, start)
    const bob = new BoardEngine({ id: 'bob', name: 'Bob' }, start)
    const canvasId = Object.values(start.dots).find((dot) => dot.kind === 'canvas')!.id
    alice.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 10, y: 10, w: 40, h: 40 },
    })
    bob.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'ellipse', x: 80, y: 20, w: 30, h: 30 },
    })
    alice.applyRemoteUpdate(bob.encodeDiff(alice.encodeStateVector()))
    bob.applyRemoteUpdate(alice.encodeDiff(bob.encodeStateVector()))
    expect(Object.values(alice.board.dots).filter((dot) => dot.kind === 'shape')).toHaveLength(2)
    expect(Object.values(bob.board.dots).filter((dot) => dot.kind === 'shape')).toHaveLength(2)
    alice.destroy()
    bob.destroy()
  })

  it('applies a full remote update onto an empty catch-up board', () => {
    const host = new BoardEngine(actor)
    const canvasId = Object.values(host.board.dots).find((dot) => dot.kind === 'canvas')!.id
    host.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 4, y: 4, w: 20, h: 20 },
    })
    const joiner = new BoardEngine(
      { id: 'bob', name: 'Bob' },
      {
        ...host.board,
        dots: {},
      },
    )
    joiner.applyRemoteUpdate(host.encodeDiff(joiner.encodeStateVector()))
    expect(Object.values(joiner.board.dots).some((dot) => dot.kind === 'shape')).toBe(true)
    host.destroy()
    joiner.destroy()
  })

  it('checkpoints, diffs, and reverts', () => {
    const engine = new BoardEngine(actor)
    const first = engine.checkpoint('start')
    engine.rename('Renamed')
    const second = engine.checkpoint('rename')
    const diff = engine.diff(first.id, second.id)
    expect(diff.changes.some((change) => change.kind === 'board')).toBe(true)
    engine.revert(first.id)
    expect(engine.board.title).toBe('Kiwi Board')
    engine.destroy()
  })

  it('deletes shapes and undoes or redoes canvas edits', () => {
    const engine = new BoardEngine(actor)
    const canvasId = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const shape = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 8, y: 8, w: 24, h: 24, stroke: '#ff0000', fill: '#00ff00' },
    })!
    expect(engine.board.dots[shape.id]).toMatchObject({ stroke: '#ff0000', fill: '#00ff00' })
    engine.applyCanvasOp({ type: 'delete-shape', canvasId, shapeId: shape.id })
    expect(engine.board.dots[shape.id]).toBeUndefined()
    engine.undoCanvas()
    expect(engine.board.dots[shape.id]?.kind).toBe('shape')
    engine.redoCanvas()
    expect(engine.board.dots[shape.id]).toBeUndefined()
    engine.destroy()
  })

  it('clones a shape onto the canvas with a new id', () => {
    const engine = new BoardEngine(actor)
    const canvasId = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const shape = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 8, y: 8, w: 24, h: 24, stroke: '#ff0000', fill: '#00ff00' },
    })!
    const cloned = engine.cloneShape(canvasId, shape)
    expect(cloned.id).not.toBe(shape.id)
    expect(cloned).toMatchObject({
      shape: 'rect',
      x: 24,
      y: 24,
      w: 24,
      h: 24,
      stroke: '#ff0000',
      fill: '#00ff00',
    })
    engine.undoCanvas()
    expect(engine.board.dots[cloned.id]).toBeUndefined()
    expect(engine.board.dots[shape.id]?.kind).toBe('shape')
    engine.destroy()
  })

  it('moves shapes, stores labels, and binds arrows', () => {
    const engine = new BoardEngine(actor)
    const canvasId = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const box = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 8, y: 8, w: 40, h: 24, text: 'Hello' },
    })!
    engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: box.id, x: 20, y: 18, text: 'Moved' },
    })
    expect(engine.board.dots[box.id]).toMatchObject({ x: 20, y: 18, text: 'Moved' })
    const arrow = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'arrow', x: 60, y: 30, w: 40, h: 0, fromId: box.id },
    })!
    expect(engine.board.dots[arrow.id]).toMatchObject({ fromId: box.id })
    const cloned = engine.cloneShape(canvasId, arrow)
    expect(cloned.fromId).toBe(box.id)
    engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: box.id, x: 40, y: 40 },
    })
    const rebound = engine.board.dots[arrow.id]
    expect(rebound?.kind).toBe('shape')
    if (rebound?.kind === 'shape') {
      expect(rebound.x !== 60 || rebound.y !== 30).toBe(true)
    }
    engine.undoCanvas()
    expect(engine.board.dots[box.id]).toMatchObject({ x: 20, y: 18 })
    expect(engine.board.dots[arrow.id]).toMatchObject({ x: 60, y: 30, fromId: box.id })
    engine.applyCanvasOp({ type: 'delete-shape', canvasId, shapeId: box.id })
    expect((engine.board.dots[arrow.id] as { fromId?: string }).fromId).toBeUndefined()
    engine.destroy()
  })

  it('resizes shapes, rebinds arrows, and unsnaps endpoints', () => {
    const engine = new BoardEngine(actor)
    const canvasId = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const box = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 8, y: 8, w: 40, h: 24 },
    })!
    const arrow = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'arrow', x: 48, y: 20, w: 40, h: 0, fromId: box.id },
    })!
    engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: box.id, w: 80, h: 48 },
    })
    const rebound = engine.board.dots[arrow.id]
    expect(rebound?.kind).toBe('shape')
    if (rebound?.kind === 'shape') {
      expect(rebound.fromId).toBe(box.id)
      expect(rebound.x !== 48 || rebound.y !== 20).toBe(true)
    }
    engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: arrow.id, x: 90, y: 90, w: 30, h: 10, fromId: null },
    })
    expect((engine.board.dots[arrow.id] as { fromId?: string }).fromId).toBeUndefined()
    expect(engine.board.dots[arrow.id]).toMatchObject({ x: 90, y: 90, w: 30, h: 10 })
    engine.destroy()
  })

  it('keeps a snapped arrow on the stored edge anchor after the target moves', () => {
    const engine = new BoardEngine(actor)
    const canvasId = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const box = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 0, y: 0, w: 100, h: 80 },
    })!
    const arrow = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: {
        shape: 'arrow',
        x: 50,
        y: 0,
        w: -70,
        h: 0,
        fromId: box.id,
        fromAnchor: { nx: 0.5, ny: 0 },
      },
    })!
    engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: box.id, x: 20, y: 10, w: 140, h: 100 },
    })
    expect(engine.board.dots[arrow.id]).toMatchObject({
      fromId: box.id,
      fromAnchor: { nx: 0.5, ny: 0 },
      x: 90,
      y: 10,
    })
    engine.destroy()
  })

  it('merges concurrent document fragment edits and snapshots JSON', () => {
    const start = createDefaultBoard({ boardId: 'boarddoctest01', title: 'Shared', actor })
    const alice = new BoardEngine(actor, start)
    const bob = new BoardEngine({ id: 'bob', name: 'Bob' }, start)
    const docId = Object.values(start.dots).find((dot) => dot.kind === 'doc')!.id
    const aliceText = new Y.XmlText()
    aliceText.insert(0, 'Hello from Alice')
    const alicePara = new Y.XmlElement('paragraph')
    alicePara.insert(0, [aliceText])
    alice.doc.getXmlFragment(`doc:${docId}`).insert(0, [alicePara])
    const bobText = new Y.XmlText()
    bobText.insert(0, 'Hello from Bob')
    const bobPara = new Y.XmlElement('paragraph')
    bobPara.insert(0, [bobText])
    bob.doc.getXmlFragment(`doc:${docId}`).insert(0, [bobPara])
    alice.applyRemoteUpdate(bob.encodeDiff(alice.encodeStateVector()))
    bob.applyRemoteUpdate(alice.encodeDiff(bob.encodeStateVector()))
    const aliceDoc = alice.board.dots[docId]
    const bobDoc = bob.board.dots[docId]
    expect(aliceDoc?.kind).toBe('doc')
    expect(bobDoc?.kind).toBe('doc')
    if (aliceDoc?.kind === 'doc' && bobDoc?.kind === 'doc') {
      const aliceJson = JSON.stringify(aliceDoc.content)
      const bobJson = JSON.stringify(bobDoc.content)
      expect(aliceJson).toBe(bobJson)
      expect(aliceJson).toContain('Hello from Alice')
      expect(aliceJson).toContain('Hello from Bob')
    }
    alice.destroy()
    bob.destroy()
  })

  it('keeps files, chat, and canvas after live heading edits from a catch-up peer', async () => {
    const start = createDefaultBoard({ boardId: 'boardliveedit01', title: 'Shared', actor })
    const alice = new BoardEngine(actor, start)
    const bob = new BoardEngine(
      { id: 'bob', name: 'Bob' },
      createCatchupBoard({
        boardId: start.boardId,
        title: start.title,
        actor: { id: 'bob', name: 'Bob' },
      }),
    )
    alice.applyRemoteUpdate(bob.encodeDiff(alice.encodeStateVector()))
    bob.applyRemoteUpdate(alice.encodeDiff(bob.encodeStateVector()))
    const docId = Object.values(alice.board.dots).find((dot) => dot.kind === 'doc')!.id
    const chatId = Object.values(alice.board.dots).find((dot) => dot.kind === 'chat')!.id
    const canvasId = Object.values(alice.board.dots).find((dot) => dot.kind === 'canvas')!.id
    const relay = (from: BoardEngine, to: BoardEngine): void => {
      from.doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === 'remote') return
        to.applyRemoteUpdate(update)
      })
    }
    relay(alice, bob)
    relay(bob, alice)
    const headingText = (engine: BoardEngine): Y.XmlText => {
      const heading = engine.doc.getXmlFragment(`doc:${docId}`).get(0)
      if (!(heading instanceof Y.XmlElement)) throw new Error('missing heading')
      const text = heading.get(0)
      if (!(text instanceof Y.XmlText)) throw new Error('missing heading text')
      return text
    }
    for (let i = 0; i < 12; i += 1) {
      const aliceHeading = headingText(alice)
      aliceHeading.insert(aliceHeading.length, 'a')
      const bobHeading = headingText(bob)
      bobHeading.insert(bobHeading.length, 'b')
    }
    await alice.sendMessage({ chatId, messageType: 'text', text: 'hello from alice' })
    await bob.addFile({
      name: 'note.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('file'),
    })
    alice.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { shape: 'rect', x: 10, y: 10, w: 40, h: 40 },
    })
    alice.applyRemoteUpdate(bob.encodeDiff(alice.encodeStateVector()))
    bob.applyRemoteUpdate(alice.encodeDiff(bob.encodeStateVector()))
    expect(alice.tryBoard()).toBeTruthy()
    expect(bob.tryBoard()).toBeTruthy()
    const kinds = (engine: BoardEngine): string[] =>
      Object.values(engine.board.dots)
        .map((dot) => dot.kind)
        .sort()
    expect(kinds(alice)).toEqual(kinds(bob))
    expect(kinds(alice)).toContain('file')
    expect(kinds(alice)).toContain('message')
    expect(kinds(alice)).toContain('shape')
    alice.destroy()
    bob.destroy()
  })

  it('emits local snapshot updates while applying a remote heading edit', () => {
    const start = createDefaultBoard({ boardId: 'boardnestedsnap1', title: 'Shared', actor })
    const alice = new BoardEngine(actor, start)
    const bob = new BoardEngine(
      { id: 'bob', name: 'Bob' },
      createCatchupBoard({
        boardId: start.boardId,
        title: start.title,
        actor: { id: 'bob', name: 'Bob' },
      }),
    )
    alice.applyRemoteUpdate(bob.encodeDiff(alice.encodeStateVector()))
    bob.applyRemoteUpdate(alice.encodeDiff(bob.encodeStateVector()))
    const docId = Object.values(alice.board.dots).find((dot) => dot.kind === 'doc')!.id
    const heading = alice.doc.getXmlFragment(`doc:${docId}`).get(0)
    if (!(heading instanceof Y.XmlElement)) throw new Error('missing heading')
    const text = heading.get(0)
    if (!(text instanceof Y.XmlText)) throw new Error('missing heading text')
    const nested: string[] = []
    let applying = false
    bob.doc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (applying && origin !== 'remote') nested.push(String(origin))
    })
    const updates: Uint8Array[] = []
    alice.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'remote') updates.push(update)
    })
    text.insert(text.length, ' from Alice')
    expect(updates.length).toBeGreaterThan(0)
    applying = true
    bob.applyRemoteUpdate(updates[0])
    applying = false
    expect(nested.length).toBeGreaterThan(0)
    expect(bob.tryBoard()).toBeTruthy()
    alice.destroy()
    bob.destroy()
  })

  it('renames docs and chats, and deletes files, docs, and chats', async () => {
    const engine = new BoardEngine(actor)
    const doc = Object.values(engine.board.dots).find((dot) => dot.kind === 'doc')!
    const chat = Object.values(engine.board.dots).find((dot) => dot.kind === 'chat')!
    engine.applyDocOp({
      docId: doc.id,
      content: doc.kind === 'doc' ? doc.content : {},
      title: 'Notes',
    })
    expect(engine.board.dots[doc.id]).toMatchObject({
      title: 'Notes',
      content: doc.kind === 'doc' ? doc.content : {},
    })
    engine.renameChat(chat.id, 'Standup')
    expect(engine.board.dots[chat.id]).toMatchObject({ title: 'Standup' })
    const message = await engine.sendMessage({
      chatId: chat.id,
      messageType: 'text',
      text: 'hello',
    })
    const media = await engine.sendMessage({
      chatId: chat.id,
      messageType: 'image',
      bytes: new TextEncoder().encode('png-bytes'),
      mimeType: 'image/png',
      name: 'shot.png',
    })
    expect(media.kind === 'message' ? media.size : undefined).toBe(9)
    const file = await engine.addFile({
      name: 'note.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('hello'),
    })
    engine.deleteDot(file.id)
    engine.deleteDot(doc.id)
    engine.deleteDot(chat.id)
    expect(engine.board.dots[file.id]).toBeUndefined()
    expect(engine.board.dots[doc.id]).toBeUndefined()
    expect(engine.board.dots[chat.id]).toBeUndefined()
    expect(engine.board.dots[message.id]).toBeUndefined()
    expect(engine.board.dots[media.id]).toBeUndefined()
    expect(Object.values(engine.board.dots).some((dot) => dot.kind === 'block')).toBe(false)
    engine.destroy()
  })

  it('keeps optional title and description through block sync', () => {
    const engine = new BoardEngine(actor)
    const doc = engine.createDoc('Notes')
    const block = Object.values(engine.board.dots).find(
      (dot) => dot.kind === 'block' && dot.docId === doc.id && dot.blockType === 'paragraph',
    )!
    const heading = Object.values(engine.board.dots).find(
      (dot) => dot.kind === 'block' && dot.docId === doc.id && dot.blockType === 'heading',
    )!
    engine.updateDot(block.id, { title: 'Agenda', description: 'First items' })
    engine.applyDocOp({
      docId: doc.id,
      content: {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 1, id: heading.id },
            content: [{ type: 'text', text: 'Notes' }],
          },
          {
            type: 'paragraph',
            attrs: { id: block.id },
            content: [{ type: 'text', text: 'Updated paragraph' }],
          },
        ],
      },
    })
    expect(engine.board.dots[block.id]).toMatchObject({
      title: 'Agenda',
      description: 'First items',
      text: 'Updated paragraph',
    })
    const shapeCanvas = Object.values(engine.board.dots).find((dot) => dot.kind === 'canvas')!
    const shape = engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId: shapeCanvas.id,
      shape: { shape: 'text', x: 10, y: 10, w: 180, h: 56, text: 'Hello' },
    })!
    engine.updateDot(shape.id, { title: 'Caption', description: 'Canvas note' })
    engine.updateDot(shape.id, { description: '' })
    expect(engine.board.dots[shape.id]).toMatchObject({ title: 'Caption', text: 'Hello' })
    expect(engine.board.dots[shape.id]?.description).toBeUndefined()
    engine.destroy()
  })
})
