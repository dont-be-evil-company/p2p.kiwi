import type { Awareness } from 'y-protocols/awareness'
import type { Actor } from '../../../shared/kiwiboard/types'

export type BoardPointer = {
  surface: 'canvas' | 'doc'
  id: string
  x: number
  y: number
}

export type AwarenessUser = {
  id: string
  name: string
  color: string
  foregroundColor: string
  docId?: string
}

export type RemotePointer = BoardPointer & {
  clientId: number
  name: string
  color: string
  foregroundColor: string
}

export const DEFAULT_CURSOR_COLOR = '#0099ff'
export const DEFAULT_CURSOR_FOREGROUND = '#ffffff'

export const awarenessUser = (actor: Actor, docId?: string): AwarenessUser => ({
  id: actor.id,
  name: actor.name,
  color: actor.color ?? DEFAULT_CURSOR_COLOR,
  foregroundColor: actor.foregroundColor ?? DEFAULT_CURSOR_FOREGROUND,
  ...(docId ? { docId } : {}),
})

const isPointer = (value: unknown): value is BoardPointer => {
  if (!value || typeof value !== 'object') return false
  const pointer = value as Record<string, unknown>
  return (
    (pointer.surface === 'canvas' || pointer.surface === 'doc') &&
    typeof pointer.id === 'string' &&
    typeof pointer.x === 'number' &&
    typeof pointer.y === 'number'
  )
}

export const readRemotePointers = (
  awareness: Awareness,
  surface: BoardPointer['surface'],
  id: string,
): RemotePointer[] => {
  const out: RemotePointer[] = []
  awareness.getStates().forEach((state, clientId) => {
    if (clientId === awareness.clientID) return
    if (!isPointer(state.pointer) || state.pointer.surface !== surface || state.pointer.id !== id) {
      return
    }
    const user = (state.user ?? {}) as Partial<AwarenessUser>
    out.push({
      ...state.pointer,
      clientId,
      name: typeof user.name === 'string' && user.name ? user.name : 'Peer',
      color: typeof user.color === 'string' && user.color ? user.color : DEFAULT_CURSOR_COLOR,
      foregroundColor:
        typeof user.foregroundColor === 'string' && user.foregroundColor
          ? user.foregroundColor
          : DEFAULT_CURSOR_FOREGROUND,
    })
  })
  return out
}

export const publishPointer = (
  awareness: Awareness | undefined,
  pointer: BoardPointer | null,
): void => {
  awareness?.setLocalStateField('pointer', pointer)
}

export const publishUser = (
  awareness: Awareness | undefined,
  actor: Actor,
  docId?: string,
): void => {
  awareness?.setLocalStateField('user', awarenessUser(actor, docId))
}
