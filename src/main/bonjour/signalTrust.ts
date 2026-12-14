export type SignalOpen<T> =
  | { status: 'trusted'; plain: T }
  | { status: 'held'; plain: T }
  | { status: 'drop' }

export type HeldSignal<T> = {
  senderId: string
  key: string
  id: string
  callId?: string
  signalType?: string
  plain: T
}

export type ReleasedSignal<T> = {
  senderId: string
  callId?: string
  signalType?: string
  plain: T
}

const SENDER_MISMATCH = 'sender mismatch'
const HELD_SIGNAL_CAP = 64

/** Decrypt with the pinned key. A key waiting for confirm is kept, not delivered. */
export const openIncomingSignal = <T>(opts: {
  expected: Uint8Array | null
  pending: Uint8Array | null
  decrypt: (senderKey: Uint8Array) => T
}): SignalOpen<T> => {
  if (opts.expected) {
    try {
      return { status: 'trusted', plain: opts.decrypt(opts.expected) }
    } catch (error) {
      const senderMismatch = error instanceof Error && error.message === SENDER_MISMATCH
      if (!opts.pending || !senderMismatch) return { status: 'drop' }
    }
  } else if (!opts.pending) {
    return { status: 'drop' }
  }
  const pending = opts.pending
  if (!pending) return { status: 'drop' }
  try {
    return { status: 'held', plain: opts.decrypt(pending) }
  } catch {
    return { status: 'drop' }
  }
}

export class HeldSignals<T> {
  private items: HeldSignal<T>[] = []

  hold(item: HeldSignal<T>): void {
    this.items = this.items.filter((existing) => existing.id !== item.id)
    this.items.push(item)
    if (this.items.length > HELD_SIGNAL_CAP) this.items.shift()
  }

  drop(senderId: string): void {
    this.items = this.items.filter((item) => item.senderId !== senderId)
  }

  take(senderId: string, key: string): Array<ReleasedSignal<T>> {
    const ready = this.items.filter((item) => item.senderId === senderId && item.key === key)
    this.items = this.items.filter((item) => item.senderId !== senderId || item.key !== key)
    return ready.map((item) => ({
      senderId: item.senderId,
      callId: item.callId,
      signalType: item.signalType,
      plain: item.plain,
    }))
  }
}
