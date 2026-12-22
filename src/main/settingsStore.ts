import type { SettingsData } from './stateKeeper'
import { applySettingsPatch, isMediaOnlyPatch, type SettingsPatch } from './settingsPatch'
import type { MediaSettingsPatch } from '../shared/mediaSettings'
import { validateMediaSettingsPatch } from '../shared/mediaSettings'

export type SettingsStorage = {
  read: () => Promise<SettingsData>
  write: (data: SettingsData) => Promise<void>
}

export type SettingsMutationResult = {
  settings: SettingsData
  mediaOnly: boolean
}

export class SettingsStore {
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly storage: SettingsStorage) {}

  read(): Promise<SettingsData> {
    return this.enqueue(() => this.storage.read())
  }

  replace(next: SettingsData): Promise<SettingsMutationResult> {
    return this.enqueue(async () => {
      const current = await this.storage.read()
      const merged = applySettingsPatch(current, next)
      await this.storage.write(merged)
      return { settings: merged, mediaOnly: false }
    })
  }

  patch(patch: SettingsPatch): Promise<SettingsMutationResult> {
    return this.enqueue(async () => {
      const current = await this.storage.read()
      const merged = applySettingsPatch(current, patch)
      await this.storage.write(merged)
      return { settings: merged, mediaOnly: isMediaOnlyPatch(patch) }
    })
  }

  patchMedia(patch: MediaSettingsPatch): Promise<SettingsMutationResult> {
    const validated = validateMediaSettingsPatch(patch)
    if (!validated.ok) return Promise.reject(new Error(validated.error))
    return this.patch(validated.patch)
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}
