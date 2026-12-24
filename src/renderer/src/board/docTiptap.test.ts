import { beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { loadDocTiptap } from './docFragment'
import { boardDocSchema, readDocFragment, seedDocFragment } from './docTiptap'

beforeAll(async () => {
  await loadDocTiptap()
})

describe('board document schema', () => {
  it('includes Simple Editor nodes and marks used by board docs', () => {
    const schema = boardDocSchema()
    expect(schema.nodes.heading).toBeTruthy()
    expect(schema.nodes.taskItem).toBeTruthy()
    expect(schema.nodes.image).toBeTruthy()
    expect(schema.nodes.blockquote).toBeTruthy()
    expect(schema.nodes.codeBlock).toBeTruthy()
    expect(schema.marks.underline).toBeTruthy()
    expect(schema.marks.highlight).toBeTruthy()
    expect(schema.marks.link).toBeTruthy()
    expect(schema.marks.subscript).toBeTruthy()
  })

  it('roundtrips image blob hashes through a Yjs fragment', () => {
    const doc = new Y.Doc()
    const content = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 3, id: 'h1' },
          content: [{ type: 'text', text: 'Notes', marks: [{ type: 'underline' }] }],
        },
        {
          type: 'image',
          attrs: {
            src: '',
            alt: 'diagram',
            blobHash: 'a'.repeat(64),
            mimeType: 'image/png',
          },
        },
      ],
    }
    seedDocFragment(doc, 'doc1', content)
    const read = readDocFragment(doc, 'doc1') as {
      content: Array<{ type: string; attrs?: { blobHash?: string; level?: number } }>
    }
    expect(read.content[0]).toMatchObject({ type: 'heading', attrs: { level: 3 } })
    expect(read.content[1]).toMatchObject({
      type: 'image',
      attrs: { blobHash: 'a'.repeat(64), mimeType: 'image/png' },
    })
  })
})
