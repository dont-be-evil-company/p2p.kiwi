import type { Extensions } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import UniqueID from '@tiptap/extension-unique-id'
import Highlight from '@tiptap/extension-highlight'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import TextAlign from '@tiptap/extension-text-align'
import Typography from '@tiptap/extension-typography'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import FindAndReplace from '@tiptap/extension-find-and-replace'
import { TextStyle } from '@tiptap/extension-text-style'
import { bytesToBlobUrl } from './blobUrl'
import { subscribeBoardBlobs } from './blobEvents'

type BlobLookup = (hash: string) => Uint8Array | undefined

let blobLookup: BlobLookup = () => undefined

export const setBoardImageBlobLookup = (lookup: BlobLookup): void => {
  blobLookup = lookup
}

export const BOARD_DOC_ID_TYPES = ['heading', 'paragraph', 'listItem', 'taskItem'] as const

export const BoardImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      blobHash: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-blob-hash'),
        renderHTML: (attributes) =>
          attributes.blobHash ? { 'data-blob-hash': attributes.blobHash } : {},
      },
      mimeType: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-mime-type'),
        renderHTML: (attributes) =>
          attributes.mimeType ? { 'data-mime-type': attributes.mimeType } : {},
      },
    }
  },
  addNodeView() {
    return ({ node }) => {
      const img = document.createElement('img')
      img.className = 'board-doc-image'
      let current = node
      let objectUrl: string | null = null
      const refresh = (): void => {
        img.alt = String(current.attrs.alt ?? '')
        img.title = String(current.attrs.title ?? '')
        const hash = typeof current.attrs.blobHash === 'string' ? current.attrs.blobHash : null
        const mime = typeof current.attrs.mimeType === 'string' ? current.attrs.mimeType : 'image/*'
        const bytes = hash ? blobLookup(hash) : undefined
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl)
          objectUrl = null
        }
        if (bytes) {
          objectUrl = bytesToBlobUrl(bytes, mime)
          img.src = objectUrl
          return
        }
        img.src = String(current.attrs.src ?? '')
      }
      refresh()
      const unsubscribe = subscribeBoardBlobs(refresh)
      return {
        dom: img,
        update: (updated) => {
          if (updated.type.name !== current.type.name) return false
          current = updated
          refresh()
          return true
        },
        destroy: () => {
          unsubscribe()
          if (objectUrl) URL.revokeObjectURL(objectUrl)
        },
      }
    }
  },
})

export const boardDocExtensions = (opts?: {
  uniqueIdFilter?: (transaction: Transaction) => boolean
}): Extensions => [
  StarterKit.configure({
    undoRedo: false,
    heading: { levels: [1, 2, 3, 4] },
    link: { openOnClick: false },
  }),
  UniqueID.configure({
    types: [...BOARD_DOC_ID_TYPES],
    filterTransaction: opts?.uniqueIdFilter
      ? (transaction) => opts.uniqueIdFilter?.(transaction) ?? true
      : undefined,
  }),
  TextStyle,
  Highlight.configure({ multicolor: true }),
  Subscript,
  Superscript,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Typography,
  TaskList,
  TaskItem.configure({ nested: true }),
  BoardImage.configure({ inline: false, allowBase64: false }),
  FindAndReplace.configure({ searchDebounceMs: 0 }),
]
