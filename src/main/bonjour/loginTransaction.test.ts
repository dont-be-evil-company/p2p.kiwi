import { describe, expect, it } from 'vitest'
import { LoginTransactions, s256Challenge } from './loginTransaction'

const reasonOf = (result: ReturnType<LoginTransactions['tryConsume']>): string =>
  result.ok === false ? result.reason : 'accepted'

const callback = (
  tx: LoginTransactions,
  started: { state: string },
  patch: Partial<{
    code: string
    state: string
    origin: string
    now: number
    route: 'bonjour-auth'
  }> = {},
) =>
  tx.tryConsume({
    code: 'code',
    state: started.state,
    origin: 'https://bonjour.example',
    now: 1_000,
    route: 'bonjour-auth',
    ...patch,
  })

describe('login transactions', () => {
  it('accepts one matching callback and rejects a second', () => {
    const tx = new LoginTransactions()
    const started = tx.start('https://bonjour.example', 1_000)
    expect(s256Challenge('nope')).not.toBe(started.challenge)
    const first = callback(tx, started)
    const second = callback(tx, started)
    expect(first.ok).toBe(true)
    expect(second).toEqual({ ok: false, reason: 'no active login' })
  })

  it('rejects unsolicited, missing, wrong, expired, and foreign callbacks without consuming', () => {
    const tx = new LoginTransactions()
    expect(callback(tx, { state: 'none' }).ok).toBe(false)
    const started = tx.start('https://bonjour.example', 1_000)
    expect(reasonOf(callback(tx, started, { state: 'wrong' }))).toBe('state mismatch')
    expect(reasonOf(callback(tx, started, { code: '' }))).toBe('missing code')
    expect(reasonOf(callback(tx, started, { origin: 'https://evil.example' }))).toBe(
      'origin mismatch',
    )
    expect(reasonOf(callback(tx, started, { now: 1_000 + 120_001 }))).toBe('expired')
    expect(callback(tx, started).ok).toBe(true)
  })

  it('a new login, cancel, or origin change invalidates the previous transaction', () => {
    const tx = new LoginTransactions()
    const first = tx.start('https://bonjour.example', 1_000)
    const second = tx.start('https://other.example', 1_000)
    expect(callback(tx, first, { origin: 'https://bonjour.example' }).ok).toBe(false)
    tx.invalidate()
    expect(reasonOf(callback(tx, second, { origin: 'https://other.example' }))).toBe(
      'no active login',
    )
  })

  it('two racing callbacks consume once', () => {
    const tx = new LoginTransactions()
    const started = tx.start('https://bonjour.example', 1_000)
    const results = [callback(tx, started), callback(tx, started)]
    expect(results.filter((result) => result.ok)).toHaveLength(1)
  })
})
