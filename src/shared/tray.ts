export type TrayMicrophone = 'unavailable' | 'muted' | 'live'

export type TrayCursors = 'unavailable' | 'on' | 'off'

export type TrayAction = 'show' | 'quit' | 'leave' | 'toggle-microphone' | 'toggle-cursors'

export type TrayLabels = {
  inCall: string
  idle: string
  show: string
  quit: string
  leave: string
  mute: string
  unmute: string
  cursorsOn: string
  cursorsOff: string
}

export type TrayStatus = {
  inCall: boolean
  microphone: TrayMicrophone
  cursors: TrayCursors
  labels: TrayLabels
}

export type TrayMenuItem =
  | { type: 'label'; label: string }
  | { type: 'separator' }
  | { type: 'action'; id: TrayAction; label: string }

const LABEL_KEYS: Array<keyof TrayLabels> = [
  'inCall',
  'idle',
  'show',
  'quit',
  'leave',
  'mute',
  'unmute',
  'cursorsOn',
  'cursorsOff',
]

export const defaultTrayStatus = (): TrayStatus => ({
  inCall: false,
  microphone: 'unavailable',
  cursors: 'unavailable',
  labels: {
    inCall: 'In a call',
    idle: 'Not in a call',
    show: 'Show',
    quit: 'Quit',
    leave: 'Leave call',
    mute: 'Mute',
    unmute: 'Unmute',
    cursorsOn: 'Turn virtual cursors on',
    cursorsOff: 'Turn virtual cursors off',
  },
})

export const isTrayStatus = (value: unknown): value is TrayStatus => {
  if (!value || typeof value !== 'object') return false
  const status = value as TrayStatus
  if (typeof status.inCall !== 'boolean') return false
  if (
    status.microphone !== 'unavailable' &&
    status.microphone !== 'muted' &&
    status.microphone !== 'live'
  ) {
    return false
  }
  if (status.cursors !== 'unavailable' && status.cursors !== 'on' && status.cursors !== 'off')
    return false
  if (!status.labels || typeof status.labels !== 'object') return false
  return LABEL_KEYS.every((key) => typeof status.labels[key] === 'string')
}

export const buildTrayMenu = (status: TrayStatus): TrayMenuItem[] => {
  const items: TrayMenuItem[] = [
    { type: 'label', label: status.inCall ? status.labels.inCall : status.labels.idle },
    { type: 'action', id: 'show', label: status.labels.show },
  ]
  if (status.inCall) items.push({ type: 'action', id: 'leave', label: status.labels.leave })
  if (status.microphone === 'live')
    items.push({ type: 'action', id: 'toggle-microphone', label: status.labels.mute })
  if (status.microphone === 'muted') {
    items.push({ type: 'action', id: 'toggle-microphone', label: status.labels.unmute })
  }
  if (status.cursors === 'on')
    items.push({ type: 'action', id: 'toggle-cursors', label: status.labels.cursorsOff })
  if (status.cursors === 'off')
    items.push({ type: 'action', id: 'toggle-cursors', label: status.labels.cursorsOn })
  items.push({ type: 'separator' }, { type: 'action', id: 'quit', label: status.labels.quit })
  return items
}
