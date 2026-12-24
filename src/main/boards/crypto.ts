import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'

const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16

const masterKeyPath = (): string => join(app.getPath('userData'), 'boards', 'master.key')

const wrap = async (plain: Buffer): Promise<Buffer> => {
  if (await safeStorage.isAsyncEncryptionAvailable()) {
    return Buffer.from(await safeStorage.encryptStringAsync(plain.toString('base64')))
  }
  return plain
}

const unwrap = async (packed: Buffer): Promise<Buffer> => {
  if (await safeStorage.isAsyncEncryptionAvailable()) {
    const raw = (await safeStorage.decryptStringAsync(packed)).result
    return Buffer.from(raw, 'base64')
  }
  return packed
}

export const loadOrCreateMasterKey = async (): Promise<Buffer> => {
  const dir = join(app.getPath('userData'), 'boards')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = masterKeyPath()
  if (existsSync(file)) return unwrap(readFileSync(file))
  const key = randomBytes(KEY_BYTES)
  writeFileSync(file, await wrap(key), { mode: 0o600 })
  return key
}

export const encryptBytes = (key: Buffer, plain: Uint8Array): Buffer => {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plain)), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, encrypted])
}

export const decryptBytes = (key: Buffer, packed: Buffer): Buffer => {
  const iv = packed.subarray(0, IV_BYTES)
  const tag = packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const data = packed.subarray(IV_BYTES + TAG_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

export const wrapBoardKey = async (boardKey: Buffer): Promise<Buffer> => wrap(boardKey)

export const unwrapBoardKey = async (packed: Buffer): Promise<Buffer> => unwrap(packed)

export const newBoardKey = (): Buffer => randomBytes(KEY_BYTES)
