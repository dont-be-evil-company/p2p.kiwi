import { decodeDeviceKey } from './envelope'

export type DevicePin = {
  publicKey: string
  verified: boolean
  pending: string | null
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
    if (current.publicKey === encoded) return 'unchanged'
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

  /** True only for a key that is the current pin, never a held rotation. */
  allows(encoded: string): boolean {
    if (!decodeDeviceKey(encoded)) return false
    for (const pin of this.pins.values()) {
      if (pin.publicKey === encoded) return true
    }
    return false
  }

  export(): Record<string, DevicePin> {
    return Object.fromEntries(this.pins)
  }

  load(saved: Record<string, DevicePin>): void {
    this.pins = new Map(Object.entries(saved))
  }
}
