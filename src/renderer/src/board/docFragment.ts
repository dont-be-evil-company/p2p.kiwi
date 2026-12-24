import type * as Y from 'yjs'
import type { BoardDocument, DocDot } from '../../../shared/kiwiboard/types'

export const DOC_SNAPSHOT_ORIGIN = 'doc-snapshot'

type DocTiptap = typeof import('./docTiptap')

let tiptap: DocTiptap | null = null

export const docFragmentName = (docId: string): string => `doc:${docId}`

export const loadDocTiptap = async (): Promise<void> => {
  if (tiptap) return
  try {
    tiptap = await import('./docTiptap')
  } catch {
    tiptap = null
  }
}

export const readDocFragment = (doc: Y.Doc, docId: string): unknown | null =>
  tiptap?.readDocFragment(doc, docId) ?? null

export const seedDocFragment = (doc: Y.Doc, docId: string, content: unknown): void => {
  tiptap?.seedDocFragment(doc, docId, content)
}

export const replaceDocFragment = (doc: Y.Doc, docId: string, content: unknown): void => {
  tiptap?.replaceDocFragment(doc, docId, content, DOC_SNAPSHOT_ORIGIN)
}

export const deleteDocFragment = (doc: Y.Doc, docId: string): void => {
  const fragment = doc.getXmlFragment(docFragmentName(docId))
  if (fragment.length > 0) fragment.delete(0, fragment.length)
}

export const seedBoardDocFragments = (doc: Y.Doc, board: BoardDocument): void => {
  if (!tiptap) return
  for (const item of Object.values(board.dots)) {
    if (item.kind === 'doc') seedDocFragment(doc, item.id, item.content)
  }
}

export const overlayDocFragments = (doc: Y.Doc, board: BoardDocument): BoardDocument => {
  if (!tiptap) return board
  for (const item of Object.values(board.dots)) {
    if (item.kind !== 'doc') continue
    const content = readDocFragment(doc, item.id)
    if (content) (item as DocDot).content = content
  }
  return board
}
