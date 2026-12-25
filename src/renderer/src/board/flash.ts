import type { BoardDot } from '../../../shared/kiwiboard/types'
import { boardState } from './boardState.svelte'

const FLASH_MS = 800
const WAIT_MS = 1600

const escaped = (id: string): string =>
  typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(id)
    : id.replace(/"/g, '\\"')

const frame = (): Promise<void> =>
  new Promise((resolve) => {
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      resolve()
    }
    requestAnimationFrame(() => finish())
    window.setTimeout(finish, 32)
  })

const targetReady = (dot: BoardDot): boolean => {
  if (dot.kind === 'shape') {
    return (
      boardState.selectedId === dot.canvasId &&
      Boolean(document.querySelector('.board-canvas canvas'))
    )
  }
  if (dot.kind === 'doc' || dot.kind === 'block' || dot.kind === 'span') {
    const docId = dot.kind === 'doc' ? dot.id : dot.docId
    if (boardState.selectedId !== docId) return false
    if (!document.querySelector('.board-doc .ProseMirror')) return false
    if (dot.kind === 'doc') return true
    const blockId = dot.kind === 'span' ? dot.blockId : dot.id
    return Boolean(document.querySelector(`.ProseMirror [data-id="${escaped(blockId)}"]`))
  }
  if (dot.kind === 'file') {
    return (
      boardState.selectedId === 'files' &&
      Boolean(document.querySelector(`[data-dot-id="${escaped(dot.id)}"]`))
    )
  }
  if (dot.kind === 'message' || dot.kind === 'chat') {
    const chatId = dot.kind === 'chat' ? dot.id : dot.chatId
    if (boardState.selectedId !== chatId) return false
    if (dot.kind === 'chat') return Boolean(document.querySelector('.board-chat'))
    return Boolean(document.querySelector(`[data-dot-id="${escaped(dot.id)}"]`))
  }
  return Boolean(document.querySelector(`[data-dot-id="${escaped(dot.id)}"]`))
}

const markFlash = (node: Element | null): HTMLElement | null => {
  if (!(node instanceof HTMLElement)) return null
  node.dataset.flash = '1'
  node.classList.add('board-dot-flash')
  return node
}

const clearFlash = (node: Element | null): void => {
  if (!(node instanceof HTMLElement)) return
  node.classList.remove('board-dot-flash')
  delete node.dataset.flash
}

const flashDocBlock = async (nonce: number, blockId: string): Promise<void> => {
  document.getElementById('board-dot-flash-style')?.remove()
  const style = document.createElement('style')
  style.id = 'board-dot-flash-style'
  style.textContent = `.ProseMirror [data-id="${escaped(blockId)}"]{outline:2px solid var(--color-warning);outline-offset:3px;animation:board-dot-flash 0.8s ease;}`
  document.head.appendChild(style)
  const started = Date.now()
  while (Date.now() - started < FLASH_MS) {
    if (boardState.flashNonce !== nonce) break
    await frame()
  }
  style.remove()
}

const flashTarget = async (nonce: number, findNode: () => Element | null): Promise<void> => {
  const started = Date.now()
  let current: HTMLElement | null = null
  while (Date.now() - started < FLASH_MS) {
    if (boardState.flashNonce !== nonce) {
      clearFlash(current)
      return
    }
    const next = markFlash(findNode())
    if (current && current !== next) clearFlash(current)
    current = next
    await frame()
  }
  clearFlash(current)
  clearFlash(findNode())
}

export const runDotFlash = async (id: string, nonce: number): Promise<void> => {
  const deadline = Date.now() + WAIT_MS
  while (Date.now() < deadline) {
    if (boardState.flashNonce !== nonce) return
    const dot = boardState.board?.dots[id]
    if (!dot) return
    if (targetReady(dot)) {
      if (dot.kind === 'shape') {
        boardState.flashDotId = id
        return
      }
      if (dot.kind === 'block' || dot.kind === 'span') {
        const blockId = dot.kind === 'span' ? dot.blockId : dot.id
        const findBlock = (): Element | null =>
          document.querySelector(`.ProseMirror [data-id="${escaped(blockId)}"]`)
        findBlock()?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        await frame()
        if (boardState.flashNonce !== nonce) return
        await flashDocBlock(nonce, blockId)
        if (boardState.flashNonce === nonce) boardState.clearFlash()
        return
      }
      const findNode = (): Element | null =>
        document.querySelector(`[data-dot-id="${escaped(id)}"]`) ??
        (dot.kind === 'doc' ? document.querySelector('.board-doc') : null) ??
        (dot.kind === 'chat' ? document.querySelector('.board-chat') : null) ??
        (dot.kind === 'canvas' ? document.querySelector('.board-canvas') : null)
      findNode()?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      await frame()
      if (boardState.flashNonce !== nonce) return
      await flashTarget(nonce, findNode)
      if (boardState.flashNonce === nonce) boardState.clearFlash()
      return
    }
    await frame()
  }
}
