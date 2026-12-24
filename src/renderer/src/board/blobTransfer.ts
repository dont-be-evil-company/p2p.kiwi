export const BLOB_CHUNK_SIZE = 16 * 1024

export type BlobChunk = {
  hash: string
  index: number
  total: number
  bytes: Uint8Array
}

export const chunkBlob = (hash: string, bytes: Uint8Array, size = BLOB_CHUNK_SIZE): BlobChunk[] => {
  const total = Math.max(1, Math.ceil(bytes.byteLength / size))
  const chunks: BlobChunk[] = []
  for (let index = 0; index < total; index += 1) {
    chunks.push({
      hash,
      index,
      total,
      bytes: bytes.subarray(index * size, Math.min(bytes.byteLength, (index + 1) * size)),
    })
  }
  return chunks
}

export class BlobAssembler {
  private parts = new Map<string, { total: number; chunks: Map<number, Uint8Array> }>()

  add(chunk: BlobChunk): Uint8Array | null {
    const current = this.parts.get(chunk.hash) ?? { total: chunk.total, chunks: new Map() }
    current.total = chunk.total
    current.chunks.set(chunk.index, chunk.bytes)
    this.parts.set(chunk.hash, current)
    if (current.chunks.size !== current.total) return null
    const ordered: Uint8Array[] = []
    let length = 0
    for (let i = 0; i < current.total; i += 1) {
      const part = current.chunks.get(i)
      if (!part) return null
      ordered.push(part)
      length += part.byteLength
    }
    const out = new Uint8Array(length)
    let offset = 0
    for (const part of ordered) {
      out.set(part, offset)
      offset += part.byteLength
    }
    this.parts.delete(chunk.hash)
    return out
  }
}

export const encodeChunkFrame = (chunk: BlobChunk): Uint8Array => {
  const header = new TextEncoder().encode(
    JSON.stringify({ hash: chunk.hash, index: chunk.index, total: chunk.total }),
  )
  const out = new Uint8Array(4 + header.byteLength + chunk.bytes.byteLength)
  new DataView(out.buffer).setUint32(0, header.byteLength)
  out.set(header, 4)
  out.set(chunk.bytes, 4 + header.byteLength)
  return out
}

export const decodeChunkFrame = (frame: Uint8Array): BlobChunk | null => {
  if (frame.byteLength < 4) return null
  const headerLen = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0)
  if (headerLen <= 0 || 4 + headerLen > frame.byteLength) return null
  try {
    const header = JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + headerLen))) as {
      hash?: unknown
      index?: unknown
      total?: unknown
    }
    if (
      typeof header.hash !== 'string' ||
      typeof header.index !== 'number' ||
      typeof header.total !== 'number'
    ) {
      return null
    }
    return {
      hash: header.hash,
      index: header.index,
      total: header.total,
      bytes: frame.subarray(4 + headerLen),
    }
  } catch {
    return null
  }
}
