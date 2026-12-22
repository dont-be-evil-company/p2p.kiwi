import type { MediaDeviceKind, MediaDeviceOption } from './types'

export type EnumeratedDevice = {
  deviceId: string
  kind: string
  label: string
  groupId: string
}

export type MediaDeviceSnapshot = {
  cameras: MediaDeviceOption[]
  microphones: MediaDeviceOption[]
  audioOutputs: MediaDeviceOption[]
  labelsUnlocked: boolean
}

export type MediaDeviceManagerOptions = {
  enumerateDevices?: () => Promise<EnumeratedDevice[]>
  addEventListener?: (type: 'devicechange', listener: () => void) => void
  removeEventListener?: (type: 'devicechange', listener: () => void) => void
  debounceMs?: number
  defaultLabel?: (kind: MediaDeviceKind, index: number) => string
}

const KINDS: MediaDeviceKind[] = ['videoinput', 'audioinput', 'audiooutput']

const isKind = (value: string): value is MediaDeviceKind =>
  value === 'videoinput' || value === 'audioinput' || value === 'audiooutput'

export class MediaDeviceManager {
  private cameras: MediaDeviceOption[] = []
  private microphones: MediaDeviceOption[] = []
  private audioOutputs: MediaDeviceOption[] = []
  private labelsUnlocked = false
  private disposed = false
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private readonly listeners = new Set<(snapshot: MediaDeviceSnapshot) => void>()
  private readonly enumerateDevices: () => Promise<EnumeratedDevice[]>
  private readonly addEventListener: (type: 'devicechange', listener: () => void) => void
  private readonly removeEventListener: (type: 'devicechange', listener: () => void) => void
  private readonly debounceMs: number
  private readonly defaultLabel: (kind: MediaDeviceKind, index: number) => string
  private readonly onDeviceChange = (): void => {
    this.scheduleRefresh()
  }

  constructor(options: MediaDeviceManagerOptions = {}) {
    this.enumerateDevices =
      options.enumerateDevices ??
      (async () => {
        const devices = await navigator.mediaDevices.enumerateDevices()
        return devices.map((device) => ({
          deviceId: device.deviceId,
          kind: device.kind,
          label: device.label,
          groupId: device.groupId,
        }))
      })
    this.addEventListener =
      options.addEventListener ??
      ((type, listener) => navigator.mediaDevices.addEventListener(type, listener))
    this.removeEventListener =
      options.removeEventListener ??
      ((type, listener) => navigator.mediaDevices.removeEventListener(type, listener))
    this.debounceMs = options.debounceMs ?? 250
    this.defaultLabel =
      options.defaultLabel ??
      ((kind, index) => {
        if (kind === 'videoinput') return `Camera ${index + 1}`
        if (kind === 'audioinput') return `Microphone ${index + 1}`
        return `Speaker ${index + 1}`
      })
  }

  start(): void {
    if (this.disposed) return
    this.addEventListener('devicechange', this.onDeviceChange)
  }

  snapshot(): MediaDeviceSnapshot {
    return {
      cameras: this.cameras,
      microphones: this.microphones,
      audioOutputs: this.audioOutputs,
      labelsUnlocked: this.labelsUnlocked,
    }
  }

  onChange(listener: (snapshot: MediaDeviceSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async refresh(): Promise<MediaDeviceSnapshot> {
    if (this.disposed) return this.snapshot()
    const generation = ++this.generation
    const devices = await this.enumerateDevices()
    if (this.disposed || generation !== this.generation) return this.snapshot()
    this.cameras = this.toOptions(devices, 'videoinput')
    this.microphones = this.toOptions(devices, 'audioinput')
    this.audioOutputs = this.toOptions(devices, 'audiooutput')
    this.labelsUnlocked = devices.some((device) => Boolean(device.label))
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
    return snapshot
  }

  async unlockLabels(
    getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>,
  ): Promise<MediaDeviceSnapshot> {
    const tryGet = async (constraints: MediaStreamConstraints): Promise<boolean> => {
      try {
        const stream = await getUserMedia(constraints)
        for (const track of stream.getTracks()) track.stop()
        return true
      } catch {
        return false
      }
    }
    if (!(await tryGet({ audio: true, video: true }))) {
      if (!(await tryGet({ audio: true }))) await tryGet({ video: true })
    }
    return this.refresh()
  }

  find(kind: MediaDeviceKind, deviceId: string): MediaDeviceOption | undefined {
    return this.list(kind).find((device) => device.deviceId === deviceId)
  }

  isAvailable(kind: MediaDeviceKind, deviceId: string): boolean {
    if (!deviceId) return true
    return this.list(kind).some((device) => device.deviceId === deviceId && device.available)
  }

  withPreference(
    kind: MediaDeviceKind,
    preferredId: string,
    _effectiveId: string,
  ): MediaDeviceOption[] {
    const devices = this.list(kind).map((device) => ({ ...device }))
    if (preferredId && !devices.some((device) => device.deviceId === preferredId)) {
      devices.push({
        deviceId: preferredId,
        kind,
        label: preferredId,
        groupId: '',
        isDefault: false,
        available: false,
      })
    }
    return devices.map((device) => ({
      ...device,
      available: device.deviceId === '' || device.available,
      isDefault: device.deviceId === '',
    }))
  }

  dispose(): void {
    this.disposed = true
    this.generation += 1
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = null
    this.removeEventListener('devicechange', this.onDeviceChange)
    this.listeners.clear()
  }

  private list(kind: MediaDeviceKind): MediaDeviceOption[] {
    if (kind === 'videoinput') return this.cameras
    if (kind === 'audioinput') return this.microphones
    return this.audioOutputs
  }

  private toOptions(devices: EnumeratedDevice[], kind: MediaDeviceKind): MediaDeviceOption[] {
    const matched = devices.filter((device) => isKind(device.kind) && device.kind === kind)
    const options: MediaDeviceOption[] = [
      {
        deviceId: '',
        kind,
        label: '',
        groupId: '',
        isDefault: true,
        available: true,
      },
    ]
    matched.forEach((device, index) => {
      if (
        !device.deviceId ||
        device.deviceId === 'default' ||
        device.deviceId === 'communications'
      ) {
        return
      }
      options.push({
        deviceId: device.deviceId,
        kind,
        label: device.label || this.defaultLabel(kind, index),
        groupId: device.groupId,
        isDefault: false,
        available: true,
      })
    })
    return options
  }

  private scheduleRefresh(): void {
    if (this.disposed) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.refresh()
    }, this.debounceMs)
  }
}

export const MEDIA_DEVICE_KINDS = KINDS
