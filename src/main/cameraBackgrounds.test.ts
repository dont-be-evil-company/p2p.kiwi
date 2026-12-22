import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  dialog: { showOpenDialog: vi.fn() },
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => ({
      isEmpty: () => bytes.length < 8,
      getSize: () => ({ width: 32, height: 32 }),
      resize: () => ({ toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0x00]) }),
      toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0x00]),
    }),
  },
}))

import { validateBackgroundBytes } from './cameraBackgrounds'

describe('validateBackgroundBytes', () => {
  it('rejects unsupported, empty and animated files', () => {
    expect(() => validateBackgroundBytes(Buffer.from('not-an-image'))).toThrow()
    expect(() => validateBackgroundBytes(Buffer.alloc(0))).toThrow()
    const animatedWebp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBP'),
      Buffer.from('ANIM'),
    ])
    expect(() => validateBackgroundBytes(animatedWebp)).toThrow(/animated/)
  })

  it('accepts a jpeg signature and normalizes the image', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0x02, 0x03])
    const normalized = validateBackgroundBytes(jpeg)
    expect(normalized.mimeType).toBe('image/jpeg')
    expect(normalized.bytes[0]).toBe(0xff)
  })
})
