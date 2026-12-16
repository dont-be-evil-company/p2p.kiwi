import { app } from 'electron'
import settings from 'electron-settings'
import { defaultSettings, type SettingsData } from './stateKeeper'
import { isLinux, isWaylandSession, linuxGpuCliArgs } from './linuxGpuFlags'

const readHardwareVideoAcceleration = (): boolean => {
  try {
    const saved = settings.getSync('settings') as Partial<SettingsData> | undefined
    if (typeof saved?.hardwareVideoAcceleration === 'boolean') {
      return saved.hardwareVideoAcceleration
    }
  } catch {
    // Settings file may not exist on first launch.
  }
  return defaultSettings.hardwareVideoAcceleration
}

const switchName = (arg: string): string => {
  const [flag] = arg.slice(2).split('=')
  return flag
}

const switchValue = (arg: string): string => {
  const eq = arg.indexOf('=')
  return eq === -1 ? '' : arg.slice(eq + 1)
}

const MDNS_HIDE_FEATURE = 'WebRtcHideLocalIpsWithMdns'

export const applyChromiumFlags = (): void => {
  if (process.platform === 'win32') {
    // Keep the renderer running while the window is minimized or covered.
    // Leave CalculateNativeWinOcclusion enabled: turning it off makes Windows
    // hit-test transformed layers at their layout box, so the centered request
    // card only receives clicks on its right edge.
    app.commandLine.appendSwitch('disable-renderer-backgrounding')
    app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
    app.commandLine.appendSwitch('disable-features', MDNS_HIDE_FEATURE)
    return
  }
  if (!isLinux) {
    app.commandLine.appendSwitch('disable-features', MDNS_HIDE_FEATURE)
    return
  }

  let disabledMdns = false
  for (const arg of linuxGpuCliArgs({
    wayland: isWaylandSession(),
    vaapi: readHardwareVideoAcceleration(),
  })) {
    const name = switchName(arg)
    const value = switchValue(arg)
    if (name === 'disable-features') {
      app.commandLine.appendSwitch(name, [MDNS_HIDE_FEATURE, value].filter(Boolean).join(','))
      disabledMdns = true
      continue
    }
    if (value) app.commandLine.appendSwitch(name, value)
    else app.commandLine.appendSwitch(name)
  }
  if (!disabledMdns) app.commandLine.appendSwitch('disable-features', MDNS_HIDE_FEATURE)
}
