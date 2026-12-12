#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'dont-be-evil-company/p2p.kiwi'
export const UPDATE_MANIFESTS = [
  'latest.yml',
  'latest-mac.yml',
  'latest-linux.yml',
  'latest-linux-arm64.yml',
]

const RELEASE_DOWNLOAD = `https://github.com/${REPO}/releases/download`

export const rewriteManifest = (yaml, tag) => {
  const base = `${RELEASE_DOWNLOAD}/${tag}/`
  return yaml.replace(
    /^([ \t]*(?:-[ \t]*)?(?:url|path):[ \t]+)(['"]?)([^'"\s]+)\2[ \t]*$/gm,
    (match, prefix, quote, value) => {
      if (/^https?:\/\//i.test(value)) return match
      return `${prefix}${base}${value}`
    },
  )
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const run = () => {
  let tag = ''
  try {
    tag = execFileSync(
      'gh',
      ['release', 'view', '--repo', REPO, '--json', 'tagName', '--jq', '.tagName'],
      { encoding: 'utf8' },
    ).trim()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`Warning: could not read the latest GitHub release (${message})`)
    return
  }
  if (!tag) {
    console.warn('Warning: the latest GitHub release has no tag; skipping update manifests')
    return
  }

  const tmp = mkdtempSync(path.join(tmpdir(), 'p2p-kiwi-updates-'))
  try {
    try {
      execFileSync(
        'gh',
        [
          'release',
          'download',
          tag,
          '--repo',
          REPO,
          '--pattern',
          'latest*.yml',
          '--dir',
          tmp,
          '--clobber',
        ],
        { stdio: 'inherit' },
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`Warning: could not download update manifests from ${tag} (${message})`)
    }

    const present = UPDATE_MANIFESTS.filter((name) => existsSync(path.join(tmp, name)))
    for (const name of UPDATE_MANIFESTS) {
      if (!present.includes(name)) console.warn(`Warning: ${tag} has no ${name}; skipping`)
    }
    if (present.length === 0) {
      console.warn(`Warning: ${tag} has no update manifests; the website will not publish a feed`)
      return
    }

    const outDir = path.join(rootDir, 'web', 'static', 'auto-updates')
    mkdirSync(outDir, { recursive: true })
    for (const name of present) {
      const yaml = readFileSync(path.join(tmp, name), 'utf8')
      writeFileSync(path.join(outDir, name), rewriteManifest(yaml, tag))
      console.log(`Wrote web/static/auto-updates/${name}`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const isDirectRun =
  process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) run()
