import { getSchema } from '@tiptap/core'
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import type { Schema } from '@tiptap/pm/model'
import type * as Y from 'yjs'
import { boardDocExtensions } from './docExtensions'
import { docFragmentName } from './docFragment'

let cachedSchema: Schema | null = null

export const boardDocSchema = (): Schema => {
  if (!cachedSchema) cachedSchema = getSchema(boardDocExtensions())
  return cachedSchema
}

export const readDocFragment = (doc: Y.Doc, docId: string): unknown | null => {
  const fragment = doc.getXmlFragment(docFragmentName(docId))
  if (fragment.length === 0) return null
  return yXmlFragmentToProsemirrorJSON(fragment)
}

export const seedDocFragment = (doc: Y.Doc, docId: string, content: unknown): void => {
  const fragment = doc.getXmlFragment(docFragmentName(docId))
  if (fragment.length > 0 || content == null) return
  prosemirrorJSONToYXmlFragment(boardDocSchema(), content, fragment)
}

export const replaceDocFragment = (
  doc: Y.Doc,
  docId: string,
  content: unknown,
  origin: unknown,
): void => {
  const fragment = doc.getXmlFragment(docFragmentName(docId))
  doc.transact(() => {
    if (fragment.length > 0) fragment.delete(0, fragment.length)
    if (content != null) prosemirrorJSONToYXmlFragment(boardDocSchema(), content, fragment)
  }, origin)
}
