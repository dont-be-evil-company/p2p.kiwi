import { describe, expect, it } from 'vitest'
import { BlobAssembler, chunkBlob, decodeChunkFrame, encodeChunkFrame } from './blobTransfer'

describe('blobTransfer', () => {
  it('chunks and reassembles a blob', () => {
    const bytes = new Uint8Array(40_000).map((_, i) => i % 251)
    const chunks = chunkBlob('a'.repeat(64), bytes, 16_000)
    expect(chunks.length).toBe(3)
    const assembler = new BlobAssembler()
    let done: Uint8Array | null = null
    for (const chunk of chunks) done = assembler.add(chunk)
    expect(done).toEqual(bytes)
  })

  it('round-trips a chunk frame', () => {
    const chunk = { hash: 'b'.repeat(64), index: 1, total: 2, bytes: new Uint8Array([1, 2, 3]) }
    expect(decodeChunkFrame(encodeChunkFrame(chunk))).toEqual(chunk)
  })
})
