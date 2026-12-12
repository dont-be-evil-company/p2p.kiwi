import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: {},
  desktopCapturer: {},
  ipcMain: {},
  screen: {},
  session: { defaultSession: {} },
}))

import { shareSurfaceFromFrame } from './screenPicker'

const display = { width: 3440, height: 1440 }

describe('shareSurfaceFromFrame', () => {
  it('keeps a frame that matches a display as a monitor', () => {
    expect(shareSurfaceFromFrame('monitor', { width: 3440, height: 1440 }, [display])).toBe(
      'monitor',
    )
    expect(shareSurfaceFromFrame(undefined, { width: 3436, height: 1444 }, [display])).toBe(
      'monitor',
    )
  })

  it('treats a smaller frame as a window even when the reported surface is monitor', () => {
    expect(shareSurfaceFromFrame('monitor', { width: 1200, height: 800 }, [display])).toBe('window')
  })

  it('keeps an explicit window or browser surface', () => {
    expect(shareSurfaceFromFrame('window', display, [display])).toBe('window')
    expect(shareSurfaceFromFrame('browser', { width: 800, height: 600 }, [display])).toBe('browser')
  })

  it('keeps a reported monitor on platforms whose capturer does not lie', () => {
    const physical = { width: 2880, height: 1620 }
    const dip = { width: 1920, height: 1080 }
    expect(shareSurfaceFromFrame('monitor', dip, [physical], true)).toBe('monitor')
    expect(shareSurfaceFromFrame('window', dip, [physical, dip], true)).toBe('window')
  })

  it('accepts either the DIP size or the physical size of a display', () => {
    const physical = { width: 2880, height: 1620 }
    const dip = { width: 1920, height: 1080 }
    expect(shareSurfaceFromFrame('monitor', dip, [physical, dip])).toBe('monitor')
    expect(shareSurfaceFromFrame(undefined, physical, [physical, dip])).toBe('monitor')
  })
})
