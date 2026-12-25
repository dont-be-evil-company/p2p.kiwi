import { downloadBlob } from '../session/screenRecorder'
import type { FileDot, MessageDot } from '../../../shared/kiwiboard/types'
import { boardState } from './boardState.svelte'
import { bytesToBlobUrl } from './blobUrl'

export const formatBytes = (size: number): string => {
  if (!Number.isFinite(size) || size < 0) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`
  return `${(size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

export const blobBytes = (hash: string | undefined): Uint8Array | null => {
  if (!hash) return null
  return boardState.engine?.blobs.get(hash) ?? null
}

export const blobUrlFor = (hash: string | undefined, mimeType: string): string | null => {
  const bytes = blobBytes(hash)
  if (!bytes) return null
  return bytesToBlobUrl(bytes, mimeType || 'application/octet-stream')
}

export const canPreviewMime = (mimeType: string | undefined): boolean => {
  if (!mimeType) return false
  return (
    mimeType.startsWith('image/') ||
    mimeType.startsWith('audio/') ||
    mimeType.startsWith('video/') ||
    mimeType === 'application/pdf'
  )
}

export const fileSize = (file: FileDot): number => file.size

export const messageSize = (message: MessageDot): number | null => {
  if (typeof message.size === 'number') return message.size
  const bytes = blobBytes(message.blobHash)
  return bytes ? bytes.byteLength : null
}

export const downloadBoardBlob = (opts: {
  hash: string | undefined
  mimeType: string | undefined
  name: string
}): boolean => {
  const bytes = blobBytes(opts.hash)
  if (!bytes) return false
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  downloadBlob(new Blob([copy], { type: opts.mimeType || 'application/octet-stream' }), opts.name)
  return true
}
