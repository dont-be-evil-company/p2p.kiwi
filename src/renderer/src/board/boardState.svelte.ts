import { createCatchupBoard, createDefaultBoard } from '../../../shared/kiwiboard/defaults'
import { newBoardId } from '../../../shared/kiwiboard/ids'
import type {
  Actor,
  BoardDocument,
  BoardDot,
  BoardSummary,
  HistoryIndex,
} from '../../../shared/kiwiboard/types'
import { BoardEngine } from './engine'
import { loadDocTiptap } from './docFragment'
import { listLocalBoards, loadEngineBoard, persistEngine } from './persist'

class BoardState {
  engine: BoardEngine | null = $state(null)
  board = $state<BoardDocument | null>(null)
  boards = $state<BoardSummary[]>([])
  historyIndex = $state<HistoryIndex>({ snapshots: [] })
  selectedId = $state<string | null>(null)
  selectedDotId = $state<string | null>(null)
  actor: Actor = { id: 'local', name: 'You' }
  sessionBoardId = $state<string | null>(null)
  resumeBoardId = $state<string | null>(null)
  flashDotId = $state<string | null>(null)
  flashNonce = $state(0)
  workNonce = $state(0)
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private hookTimer: ReturnType<typeof setTimeout> | null = null
  private unsub: (() => void) | null = null

  get selectedDot(): BoardDot | null {
    if (!this.board || !this.selectedDotId) return null
    return this.board.dots[this.selectedDotId] ?? null
  }

  async refreshList(): Promise<void> {
    this.boards = await listLocalBoards()
  }

  flashDot(id: string): void {
    this.flashDotId = id
    this.flashNonce += 1
  }

  clearFlash(): void {
    this.flashDotId = null
  }

  showWork(): void {
    this.workNonce += 1
  }

  async setActor(actor: Actor): Promise<void> {
    this.actor = actor
    if (this.engine) {
      this.engine.awareness.setLocalStateField('user', {
        id: actor.id,
        name: actor.name,
        color: actor.color ?? '#0099ff',
        foregroundColor: actor.foregroundColor ?? '#ffffff',
      })
    }
  }

  async openBoard(boardId: string): Promise<void> {
    await loadDocTiptap()
    await this.closeBoard()
    const engine = new BoardEngine(this.actor)
    const loaded = await loadEngineBoard(engine, boardId)
    if (!loaded) {
      engine.destroy()
      throw new Error('board not found')
    }
    this.bind(engine)
  }

  async createBoard(title = 'Kiwi Board'): Promise<string> {
    await loadDocTiptap()
    await this.closeBoard()
    const board = createDefaultBoard({
      boardId: newBoardId(),
      title,
      actor: this.actor,
    })
    const engine = new BoardEngine(this.actor, board)
    const doc = Object.values(board.dots).find((dot) => dot.kind === 'doc')
    if (doc && doc.kind === 'doc') engine.applyDocOp({ docId: doc.id, content: doc.content })
    this.bind(engine)
    await persistEngine(engine)
    await this.refreshList()
    return board.boardId
  }

  async ensureSessionBoard(resumeId?: string | null): Promise<string> {
    if (resumeId) {
      try {
        await this.openBoard(resumeId)
        this.sessionBoardId = resumeId
        return resumeId
      } catch {
        /* fall through to create */
      }
    }
    if (this.engine && this.sessionBoardId === this.engine.currentBoardId()) {
      return this.sessionBoardId
    }
    const id = await this.createBoard('Session board')
    this.sessionBoardId = id
    return id
  }

  async attachRemoteBoard(boardId: string, title: string): Promise<void> {
    await loadDocTiptap()
    this.sessionBoardId = boardId
    try {
      await this.openBoard(boardId)
    } catch {
      const board = createCatchupBoard({ boardId, title, actor: this.actor })
      const engine = new BoardEngine(this.actor, board)
      this.bind(engine)
    }
  }

  scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      void this.saveNow()
    }, 400)
  }

  async saveNow(): Promise<void> {
    if (!this.engine) return
    const last = this.engine.historyIndex.snapshots.at(-1)
    if (!last || Date.now() - last.at > 120_000) {
      this.engine.checkpoint('Autosave')
      this.syncHistory()
    }
    await persistEngine(this.engine)
    await this.refreshList()
  }

  rename(title: string): void {
    if (!this.engine) return
    this.engine.rename(title)
    void this.saveNow()
  }

  deleteDot(id: string): void {
    if (!this.engine || !this.board) return
    const dot = this.board.dots[id]
    if (!dot) return
    this.engine.deleteDot(id)
    const remaining = Object.values(this.engine.board.dots)
    if (dot.kind === 'doc' || dot.kind === 'chat' || dot.kind === 'canvas') {
      if (this.selectedId === id || this.selectedDotId === id) {
        const next = remaining.find((item) => item.kind === dot.kind)
        this.selectedId = next?.id ?? null
        this.selectedDotId = next?.id ?? null
      }
      return
    }
    if (dot.kind === 'file') {
      this.selectedId = 'files'
      if (this.selectedDotId === id) this.selectedDotId = null
      return
    }
    if (this.selectedDotId === id) this.selectedDotId = null
  }

  checkpoint(label = 'Checkpoint'): void {
    if (!this.engine) return
    this.engine.checkpoint(label)
    this.syncHistory()
    void this.saveNow()
  }

  revert(snapshotId: string): void {
    if (!this.engine) return
    this.engine.revert(snapshotId)
    this.syncHistory()
    void this.saveNow()
  }

  syncHistory(): void {
    this.historyIndex = this.engine
      ? { snapshots: [...this.engine.historyIndex.snapshots] }
      : { snapshots: [] }
  }

  async closeBoard(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (this.engine) {
      await persistEngine(this.engine)
      this.unsub?.()
      this.engine.destroy()
    }
    this.engine = null
    this.board = null
    this.historyIndex = { snapshots: [] }
    this.selectedDotId = null
    this.unsub = null
  }

  private bind(engine: BoardEngine): void {
    this.engine = engine
    this.unsub = engine.subscribe((board) => {
      this.board = board
      this.scheduleSave()
      if (this.hookTimer) clearTimeout(this.hookTimer)
      this.hookTimer = setTimeout(() => {
        void window.KiwiApi.runHook?.('board_change', {
          boardId: board.boardId,
          title: board.title,
          lastModifiedAt: board.lastModifiedAt,
        })
      }, 500)
    })
    const dots = engine.tryBoard()?.dots ?? {}
    const first = Object.values(dots).find((dot) => dot.kind === 'canvas') ?? Object.values(dots)[0]
    this.selectedId = first?.id ?? null
    this.selectedDotId = first?.id ?? null
    this.syncHistory()
  }
}

export const boardState = new BoardState()
