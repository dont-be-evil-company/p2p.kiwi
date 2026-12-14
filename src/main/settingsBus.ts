import type { SettingsData } from './stateKeeper'

type Listener = (settings: SettingsData) => void

const listeners = new Set<Listener>()

export const onSettingsSaved = (listener: Listener): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const emitSettingsSaved = (settings: SettingsData): void => {
  for (const listener of listeners) listener(settings)
}
