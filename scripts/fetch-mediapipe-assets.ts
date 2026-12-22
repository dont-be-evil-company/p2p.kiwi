import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, readFile, rename, writeFile, copyFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type MediaPipeRuntimeFile = {
  from: string
  to: string
  sha256?: string
}

export type MediaPipeAssetManifest = {
  packageName: string
  packageVersion: string
  outputDir: string
  model: {
    file: string
    url: string
    sha256: string
  }
  runtimeFiles: MediaPipeRuntimeFile[]
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

export const loadManifest = async (
  manifestPath = join(repoRoot, 'scripts/mediapipe-assets.json'),
): Promise<MediaPipeAssetManifest> =>
  JSON.parse(await readFile(manifestPath, 'utf8')) as MediaPipeAssetManifest

const fileSha256 = async (path: string): Promise<string | null> => {
  try {
    return sha256(await readFile(path))
  } catch {
    return null
  }
}

const writeAtomically = async (path: string, bytes: Buffer): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, bytes)
  await rename(tmp, path)
}

const resolvePackageRoot = async (manifest: MediaPipeAssetManifest): Promise<string> => {
  let current = dirname(require.resolve(manifest.packageName, { paths: [repoRoot] }))
  while (current !== dirname(current)) {
    try {
      const installed = JSON.parse(await readFile(join(current, 'package.json'), 'utf8')) as {
        name?: string
        version?: string
      }
      if (installed.name === manifest.packageName) {
        if (installed.version !== manifest.packageVersion) {
          throw new Error(
            `${manifest.packageName} ${installed.version ?? 'unknown'} is installed; expected ${manifest.packageVersion}`,
          )
        }
        return current
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('is installed; expected')) throw error
    }
    current = dirname(current)
  }
  throw new Error(`unable to resolve ${manifest.packageName}`)
}

const ensureHashedFile = async (path: string, expected: string, bytes: Buffer): Promise<void> => {
  const actual = sha256(bytes)
  if (actual !== expected) {
    throw new Error(`checksum mismatch for ${path}: expected ${expected}, got ${actual}`)
  }
  if ((await fileSha256(path)) === expected) return
  await writeAtomically(path, bytes)
}

export const ensureMediapipeAssets = async (
  options: {
    root?: string
    manifest?: MediaPipeAssetManifest
    fetchModel?: (url: string) => Promise<Buffer>
  } = {},
): Promise<string> => {
  const root = options.root ?? repoRoot
  const manifest = options.manifest ?? (await loadManifest())
  const outputDir = resolve(root, manifest.outputDir)
  const packageRoot = await resolvePackageRoot(manifest)
  await mkdir(join(outputDir, 'wasm'), { recursive: true })

  for (const file of manifest.runtimeFiles) {
    const source = join(packageRoot, file.from)
    const destination = join(outputDir, file.to)
    const bytes = await readFile(source)
    if (file.sha256) {
      await ensureHashedFile(destination, file.sha256, bytes)
    } else {
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(source, destination)
    }
  }

  const modelPath = join(outputDir, manifest.model.file)
  if ((await fileSha256(modelPath)) !== manifest.model.sha256) {
    const fetchModel =
      options.fetchModel ??
      (async (url: string) => {
        const response = await fetch(url)
        if (!response.ok) {
          throw new Error(`failed to download ${url}: ${response.status} ${response.statusText}`)
        }
        return Buffer.from(await response.arrayBuffer())
      })
    await ensureHashedFile(modelPath, manifest.model.sha256, await fetchModel(manifest.model.url))
  }

  const checksumLines = [
    `${manifest.model.file}  ${manifest.model.sha256}`,
    ...manifest.runtimeFiles
      .filter((file) => file.sha256)
      .map((file) => `${file.to}  ${file.sha256}`),
    '',
    'Model: MediaPipe Selfie Segmenter Landscape float16 v1',
    'Model license: Apache-2.0',
    `Runtime: ${manifest.packageName} ${manifest.packageVersion}`,
    'Runtime license: Apache-2.0',
    '',
  ]
  await writeFile(join(outputDir, 'CHECKSUMS.txt'), checksumLines.join('\n'))
  return outputDir
}

const isDirectRun =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  void ensureMediapipeAssets()
    .then((outputDir) => {
      console.log(`MediaPipe assets ready in ${outputDir}`)
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
}
