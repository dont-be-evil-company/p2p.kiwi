import { describe, expect, it } from 'vitest'
import { startAuthLoopback } from './loopback'

describe('auth loopback', () => {
  it('rejects a token callback without closing, then accepts one code and state', async () => {
    let accepted = 0
    const loop = await startAuthLoopback(async (callback) => {
      accepted += callback.code === 'code' && callback.state === 'state' ? 1 : 0
      return callback.code === 'code' && callback.state === 'state'
    })
    const bad = await fetch(`${loop.url}?token=secret`)
    expect(bad.status).toBe(400)
    const duplicate = await fetch(`${loop.url}?code=a&code=b&state=state`)
    expect(duplicate.status).toBe(400)
    const good = await fetch(`${loop.url}?code=code&state=state`)
    expect(good.status).toBe(200)
    expect(accepted).toBe(1)
    loop.close()
  })
})
