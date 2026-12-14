import { decodeDeviceKey } from './envelope'

export type DevicePin = {
  publicKey: string
  verified: boolean
  pending: string | null
}

const sameKey = (left: string, right: string): boolean => {
  if (left === right) return true
  const a = decodeDeviceKey(left)
  const b = decodeDeviceKey(right)
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

export type PinDecision = 'pinned' | 'unchanged' | 'held' | 'invalid'

/**
 * First server-supplied key is trust-on-first-use and marked unverified.
 * A later key is stored as pending until confirm(). A direct-invite coordinator
 * key is stored verified. Public keys only; this store never holds secrets.
 */
export class DeviceTrust {
  private pins = new Map<string, DevicePin>()

  observe(peerId: string, encoded: string): PinDecision {
    if (!peerId || !decodeDeviceKey(encoded)) return 'invalid'
    const current = this.pins.get(peerId)
    if (!current) {
      this.pins.set(peerId, { publicKey: encoded, verified: false, pending: null })
      return 'pinned'
    }
    if (sameKey(current.publicKey, encoded)) return 'unchanged'
    if (current.pending && sameKey(current.pending, encoded)) return 'unchanged'
    current.pending = encoded
    return 'held'
  }

  pinVerified(peerId: string, encoded: string): boolean {
    if (!peerId || !decodeDeviceKey(encoded)) return false
    this.pins.set(peerId, { publicKey: encoded, verified: true, pending: null })
    return true
  }

  confirm(peerId: string): boolean {
    const current = this.pins.get(peerId)
    if (!current?.pending) return false
    current.publicKey = current.pending
    current.pending = null
    current.verified = true
    return true
  }

  expected(peerId: string): string | null {
    return this.pins.get(peerId)?.publicKey ?? null
  }

  pending(peerId: string): string | null {
    return this.pins.get(peerId)?.pending ?? null
  }

  /** True only for a key that is the current pin, never a held rotation. */
  allows(encoded: string): boolean {
    if (!decodeDeviceKey(encoded)) return false
    for (const pin of this.pins.values()) {
      if (sameKey(pin.publicKey, encoded)) return true
    }
    return false
  }

  /** True when this exact key is the held rotation for the peer. */
  holds(peerId: string, encoded: string): boolean {
    const pin = this.pins.get(peerId)
    if (!pin?.pending || !sameKey(pin.pending, encoded)) return false
    return !sameKey(pin.publicKey, encoded)
  }

  export(): Record<string, DevicePin> {
    return Object.fromEntries(this.pins)
  }

  load(saved: Record<string, DevicePin>): void {
    this.pins = new Map(Object.entries(saved))
  }
}
