import { createHash, randomBytes } from 'node:crypto'

export const LOGIN_TTL_MS = 120_000

export type LoginCallback = {
  code: string
  state: string
  origin: string
  now: number
  route: 'bonjour-auth'
}

export type LoginGrant = {
  verifier: string
  origin: string
  state: string
}

type Transaction = {
  state: string
  verifier: string
  challenge: string
  origin: string
  expiresAt: number
  consumed: boolean
}

const urlSafe = (bytes: number): string => randomBytes(bytes).toString('base64url')

export const s256Challenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url')

/** One in-memory login. A new start, cancel, or origin change drops the previous one. */
export class LoginTransactions {
  private current: Transaction | null = null

  start(origin: string, now: number): { state: string; challenge: string } {
    const verifier = urlSafe(32)
    const state = urlSafe(32)
    this.current = {
      state,
      verifier,
      challenge: s256Challenge(verifier),
      origin,
      expiresAt: now + LOGIN_TTL_MS,
      consumed: false,
    }
    return { state, challenge: this.current.challenge }
  }

  invalidate(): void {
    this.current = null
  }

  activeState(): string | null {
    if (!this.current || this.current.consumed) return null
    return this.current.state
  }

  /**
   * Checks the active transaction and consumes it only when every check passes.
   * A mismatch leaves the transaction available for the real callback.
   */
  tryConsume(
    callback: LoginCallback,
  ): { ok: true; grant: LoginGrant } | { ok: false; reason: string } {
    const tx = this.current
    if (!tx || tx.consumed) return { ok: false, reason: 'no active login' }
    if (callback.now > tx.expiresAt) return { ok: false, reason: 'expired' }
    if (callback.route !== 'bonjour-auth') return { ok: false, reason: 'route mismatch' }
    if (callback.origin !== tx.origin) return { ok: false, reason: 'origin mismatch' }
    if (callback.state !== tx.state) return { ok: false, reason: 'state mismatch' }
    if (!callback.code) return { ok: false, reason: 'missing code' }
    tx.consumed = true
    return { ok: true, grant: { verifier: tx.verifier, origin: tx.origin, state: tx.state } }
  }
}
