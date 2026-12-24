import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
  },
}))

const { resolveLuaBinary } = await import('./runtime')

const runBootstrap = (script: string): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const binary = resolveLuaBinary()
    if (!binary) {
      reject(new Error('LuaJIT was not found'))
      return
    }
    const child = spawn(binary, [join(process.cwd(), 'native/lua-runtime/bootstrap.lua')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      const line = buffer.split('\n').find((item) => item.trim())
      if (!line) return
      const message = JSON.parse(line) as { ok: boolean; value?: unknown; error?: string }
      child.kill()
      if (message.ok) resolve(message.value)
      else reject(new Error(message.error || 'script failed'))
    })
    child.on('error', reject)
    child.stdin.write(
      JSON.stringify({
        type: 'run',
        id: 1,
        script,
        context: { event: 'test' },
        permissions: { shell: false },
      }) + '\n',
    )
  })

describe('Lua runtime bootstrap', () => {
  it('runs a sandboxed script and returns a value', async () => {
    await expect(runBootstrap('return 1 + 2')).resolves.toBe(3)
  })

  it('exposes the hook context table', async () => {
    await expect(runBootstrap('return context.event')).resolves.toBe('test')
  })

  it('does not expose os.execute by default', async () => {
    await expect(runBootstrap('return os')).resolves.toBeUndefined()
  })
})
