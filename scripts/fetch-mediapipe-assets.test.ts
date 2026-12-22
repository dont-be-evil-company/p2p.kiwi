import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ensureMediapipeAssets, loadManifest, sha256 } from './fetch-mediapipe-assets'

describe('fetch-mediapipe-assets', () => {
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('copies runtime files and downloads the pinned model once', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kiwi-mediapipe-'))
    dirs.push(root)
    const manifest = await loadManifest()
    const modelBytes = Buffer.from('segmenter-model')
    const pinned = {
      ...manifest,
      outputDir: 'generated-mediapipe',
      model: { ...manifest.model, sha256: sha256(modelBytes) },
    }
    let downloads = 0
    const fetchModel = async (): Promise<Buffer> => {
      downloads += 1
      return modelBytes
    }

    const outputDir = await ensureMediapipeAssets({ root, manifest: pinned, fetchModel })
    expect(await readFile(join(outputDir, 'selfie_segmenter_landscape.tflite'))).toEqual(modelBytes)
    expect(await readFile(join(outputDir, 'wasm/vision_wasm_internal.wasm'))).toBeTruthy()
    expect(await readFile(join(outputDir, 'LICENSE.mediapipe'), 'utf8')).toContain('Apache License')
    expect(downloads).toBe(1)

    await ensureMediapipeAssets({ root, manifest: pinned, fetchModel })
    expect(downloads).toBe(1)
  })

  it('rejects a model download that does not match the pinned checksum', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kiwi-mediapipe-'))
    dirs.push(root)
    const manifest = await loadManifest()
    await expect(
      ensureMediapipeAssets({
        root,
        manifest: { ...manifest, outputDir: 'generated-mediapipe' },
        fetchModel: async () => Buffer.from('wrong-model'),
      }),
    ).rejects.toThrow(/checksum mismatch/)
  })
})
