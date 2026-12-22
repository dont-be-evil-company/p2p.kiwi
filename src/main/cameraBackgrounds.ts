import { app, dialog, nativeImage } from 'electron'
import { createHash, randomBytes } from 'crypto'
import { mkdir, readdir, readFile, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { isBackgroundId } from '../shared/mediaSettings'
import type { CameraBackgroundInfo } from '../shared/mediaTypes'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_PIXELS = 4096 * 4096
const MAX_EDGE = 4096

export type LoadedCameraBackground = {
  mimeType: string
  bytes: ArrayBuffer
}

const backgroundsDir = (): string => join(app.getPath('userData'), 'camera-backgrounds')

const safePath = (backgroundId: string): string => {
  if (!isBackgroundId(backgroundId)) throw new Error('invalid background id')
  return join(backgroundsDir(), `${backgroundId}.img`)
}

const detectMime = (bytes: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

const isAnimated = (bytes: Buffer, mime: string): boolean => {
  if (mime === 'image/png' && bytes.includes(Buffer.from('acTL'))) return true
  if (mime === 'image/webp' && bytes.includes(Buffer.from('ANIM'))) return true
  return false
}

const normalizeImage = (bytes: Buffer): { mimeType: 'image/jpeg'; bytes: Buffer } => {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) throw new Error('malformed image')
  const size = image.getSize()
  if (size.width <= 0 || size.height <= 0) throw new Error('malformed image')
  if (size.width * size.height > MAX_PIXELS || size.width > MAX_EDGE || size.height > MAX_EDGE) {
    const scale = Math.min(MAX_EDGE / size.width, MAX_EDGE / size.height, 1)
    const resized = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    })
    return { mimeType: 'image/jpeg', bytes: resized.toJPEG(90) }
  }
  return { mimeType: 'image/jpeg', bytes: image.toJPEG(90) }
}

export const validateBackgroundBytes = (
  bytes: Buffer,
): { mimeType: 'image/jpeg'; bytes: Buffer } => {
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new Error('invalid background size')
  const mime = detectMime(bytes)
  if (!mime) throw new Error('unsupported background type')
  if (isAnimated(bytes, mime)) throw new Error('animated backgrounds are not supported')
  return normalizeImage(bytes)
}

export const listCameraBackgrounds = async (): Promise<CameraBackgroundInfo[]> => {
  await mkdir(backgroundsDir(), { recursive: true, mode: 0o700 })
  const names = await readdir(backgroundsDir())
  return names
    .filter((name) => name.endsWith('.img'))
    .map((name) => name.slice(0, -4))
    .filter((id) => isBackgroundId(id))
    .map((id) => ({ id, name: id }))
}

export const loadCameraBackground = async (
  backgroundId: string,
): Promise<LoadedCameraBackground | null> => {
  try {
    const bytes = await readFile(safePath(backgroundId))
    return {
      mimeType: 'image/jpeg',
      bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    }
  } catch {
    return null
  }
}

export const importCameraBackground = async (): Promise<CameraBackgroundInfo | null> => {
  const picked = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  const raw = await readFile(picked.filePaths[0])
  const normalized = validateBackgroundBytes(raw)
  await mkdir(backgroundsDir(), { recursive: true, mode: 0o700 })
  const id = createHash('sha256').update(randomBytes(16)).digest('hex').slice(0, 16)
  await writeFile(safePath(id), normalized.bytes, { mode: 0o600 })
  return { id, name: id }
}

export const deleteCameraBackground = async (backgroundId: string): Promise<void> => {
  await unlink(safePath(backgroundId))
}
