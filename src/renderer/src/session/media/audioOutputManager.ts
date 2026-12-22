export type SinkCapableAudio = HTMLMediaElement & {
  setSinkId?: (deviceId: string) => Promise<void>
  sinkId?: string
}

export const supportsAudioOutputSelection = (
  element: SinkCapableAudio | null = typeof Audio === 'function' ? new Audio() : null,
): boolean => Boolean(element && typeof element.setSinkId === 'function')

export class AudioOutputManager {
  private elements = new Set<SinkCapableAudio>()
  private deviceId = ''
  private supported = supportsAudioOutputSelection()

  isSupported(): boolean {
    return this.supported
  }

  currentDeviceId(): string {
    return this.deviceId
  }

  register(element: SinkCapableAudio): void {
    this.elements.add(element)
    void this.applyTo(element, this.deviceId)
  }

  unregister(element: SinkCapableAudio): void {
    this.elements.delete(element)
  }

  async setDevice(deviceId: string): Promise<void> {
    if (!this.supported) {
      if (deviceId) throw new Error('audio output selection is not supported')
      this.deviceId = ''
      return
    }
    const previous = this.deviceId
    const switched: SinkCapableAudio[] = []
    try {
      for (const element of this.elements) {
        await this.applyTo(element, deviceId)
        switched.push(element)
      }
      this.deviceId = deviceId
    } catch (error) {
      for (const element of switched) {
        try {
          await this.applyTo(element, previous)
        } catch {
          // Report the original failure; playback may be inconsistent.
        }
      }
      throw error
    }
  }

  async recoverDefault(): Promise<void> {
    if (!this.supported) return
    for (const element of this.elements) {
      try {
        await this.applyTo(element, '')
      } catch {
        // Keep trying the remaining elements.
      }
    }
  }

  dispose(): void {
    this.elements.clear()
  }

  private async applyTo(element: SinkCapableAudio, deviceId: string): Promise<void> {
    if (typeof element.setSinkId !== 'function') return
    await element.setSinkId(deviceId)
  }
}
