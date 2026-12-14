import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'
import { buildTrayMenu, type TrayAction, type TrayMenuItem, type TrayStatus } from '../shared/tray'

const template = (
  items: TrayMenuItem[],
  input: {
    show: () => void
    quit: () => void
    action: (action: Exclude<TrayAction, 'show' | 'quit'>) => void
  },
): MenuItemConstructorOptions[] =>
  items.map((item) => {
    if (item.type === 'separator') return { type: 'separator' }
    if (item.type === 'label') return { label: item.label, enabled: false }
    return {
      label: item.label,
      click: () => {
        if (item.id === 'show') input.show()
        else if (item.id === 'quit') input.quit()
        else input.action(item.id)
      },
    }
  })

export const createTray = (input: {
  icon: string
  show: () => void
  quit: () => void
  action: (action: Exclude<TrayAction, 'show' | 'quit'>) => void
  status: () => TrayStatus
}): { refresh: () => void; destroy: () => void } => {
  const tray = new Tray(nativeImage.createFromPath(input.icon))
  const menu = (): Menu => {
    tray.setToolTip('p2p.kiwi')
    return Menu.buildFromTemplate(
      template(buildTrayMenu(input.status()), {
        show: input.show,
        quit: input.quit,
        action: input.action,
      }),
    )
  }
  const render = (): void => {
    if (tray.isDestroyed()) return
    tray.setContextMenu(menu())
  }
  const popup = (): void => {
    if (tray.isDestroyed()) return
    tray.popUpContextMenu(menu())
  }
  render()
  tray.on('click', () => {
    if (process.platform === 'linux') popup()
    else input.show()
  })
  tray.on('right-click', popup)
  return {
    refresh: render,
    destroy: () => {
      if (!tray.isDestroyed()) tray.destroy()
    },
  }
}
