import { describe, expect, it } from 'vitest'
import { buildTrayMenu, defaultTrayStatus, type TrayLabels, type TrayStatus } from './tray'

const labels: TrayLabels = {
  inCall: 'In a call',
  idle: 'Not in a call',
  show: 'Show',
  quit: 'Quit',
  leave: 'Leave call',
  mute: 'Mute',
  unmute: 'Unmute',
  cursorsOn: 'Turn virtual cursors on',
  cursorsOff: 'Turn virtual cursors off',
}

const status = (patch: Partial<TrayStatus>): TrayStatus => ({
  ...defaultTrayStatus(),
  ...patch,
  labels,
})

describe('buildTrayMenu', () => {
  it('always offers show and quit when idle', () => {
    expect(buildTrayMenu(status({}))).toEqual([
      { type: 'label', label: 'Not in a call' },
      { type: 'action', id: 'show', label: 'Show' },
      { type: 'separator' },
      { type: 'action', id: 'quit', label: 'Quit' },
    ])
  })

  it('adds leave, mute, and turning cursors on during a call', () => {
    expect(
      buildTrayMenu(
        status({
          inCall: true,
          microphone: 'live',
          cursors: 'off',
        }),
      ),
    ).toEqual([
      { type: 'label', label: 'In a call' },
      { type: 'action', id: 'show', label: 'Show' },
      { type: 'action', id: 'leave', label: 'Leave call' },
      { type: 'action', id: 'toggle-microphone', label: 'Mute' },
      { type: 'action', id: 'toggle-cursors', label: 'Turn virtual cursors on' },
      { type: 'separator' },
      { type: 'action', id: 'quit', label: 'Quit' },
    ])
  })

  it('switches mute and cursor labels from the current status', () => {
    const items = buildTrayMenu(
      status({
        inCall: true,
        microphone: 'muted',
        cursors: 'on',
      }),
    )
    expect(items).toContainEqual({ type: 'action', id: 'toggle-microphone', label: 'Unmute' })
    expect(items).toContainEqual({
      type: 'action',
      id: 'toggle-cursors',
      label: 'Turn virtual cursors off',
    })
  })

  it('hides mute and cursors when they are unavailable', () => {
    const ids = buildTrayMenu(
      status({
        inCall: true,
        microphone: 'unavailable',
        cursors: 'unavailable',
      }),
    ).flatMap((item) => (item.type === 'action' ? [item.id] : []))
    expect(ids).toEqual(['show', 'leave', 'quit'])
  })
})
