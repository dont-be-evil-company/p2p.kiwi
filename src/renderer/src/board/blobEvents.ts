const listeners = new Set<() => void>()

export const notifyBoardBlobs = (): void => {
  for (const listener of listeners) listener()
}

export const subscribeBoardBlobs = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
