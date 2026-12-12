import { describe, expect, it } from 'vitest'
import { rewriteManifest } from './sync-update-manifests.mjs'

describe('rewriteManifest', () => {
  it('points relative artifact urls at the GitHub release and keeps checksums', () => {
    const input = `version: 3.11.0
files:
  - url: p2p-kiwi_x86_64.AppImage
    sha512: abc
    size: 10
  - url: https://example.com/already.deb
    sha512: def
path: p2p-kiwi_x86_64.AppImage
sha512: abc
`
    const output = rewriteManifest(input, 'v3.11.0')
    const release =
      'https://github.com/dont-be-evil-company/p2p.kiwi/releases/download/v3.11.0/p2p-kiwi_x86_64.AppImage'
    expect(output).toContain(`url: ${release}`)
    expect(output).toContain(`path: ${release}`)
    expect(output).toContain('url: https://example.com/already.deb')
    expect(output).toContain('sha512: abc')
    expect(output).toContain('size: 10')
  })
})
