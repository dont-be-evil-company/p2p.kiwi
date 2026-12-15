import { createRequire } from 'node:module'

export type HostAwakeReason = 'share' | 'control'

export type HostAwakeBlocker = {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
  isStarted: (id: number) => boolean
}

const requireElectron = createRequire(import.meta.url)

export const loadHostAwakeBlocker = (): HostAwakeBlocker | null => {
  try {
    const electron = requireElectron('electron') as { powerSaveBlocker?: HostAwakeBlocker } | string
    if (!electron || typeof electron === 'string' || !electron.powerSaveBlocker?.start) return null
    return electron.powerSaveBlocker
  } catch {
    return null
  }
}

export const createHostAwake = (
  getBlocker: () => HostAwakeBlocker | null,
): ((reason: HostAwakeReason, active: boolean) => void) => {
  const reasons = new Set<HostAwakeReason>()
  let id: number | null = null
  return (reason, active): void => {
    if (active) reasons.add(reason)
    else reasons.delete(reason)
    const blocker = getBlocker()
    if (reasons.size > 0) {
      if (id === null || !blocker?.isStarted(id)) {
        id = blocker ? blocker.start('prevent-app-suspension') : null
      }
      return
    }
    if (id !== null && blocker?.isStarted(id)) blocker.stop(id)
    id = null
  }
}

export const setHostAwake = createHostAwake(loadHostAwakeBlocker)
