import { BrowserWindow, Notification, nativeImage } from 'electron'

type Notice = {
  tag: string
  title: string
  body: string
}

const isNotice = (value: unknown): value is Notice => {
  if (!value || typeof value !== 'object') return false
  const notice = value as Notice
  return (
    typeof notice.tag === 'string' &&
    notice.tag.length > 0 &&
    notice.tag.length <= 200 &&
    typeof notice.title === 'string' &&
    notice.title.length > 0 &&
    notice.title.length <= 500 &&
    typeof notice.body === 'string' &&
    notice.body.length <= 500
  )
}

const windowNeedsAttention = (win: BrowserWindow): boolean =>
  !win.isVisible() || win.isMinimized() || !win.isFocused()

export const createOsNotifications = (input: {
  icon: string
  show: () => void
}): {
  show: (payload: unknown, win: BrowserWindow) => void
  close: (tag: unknown) => void
} => {
  const open = new Map<string, Electron.Notification>()
  const image = nativeImage.createFromPath(input.icon)
  return {
    show: (payload, win): void => {
      if (!isNotice(payload) || win.isDestroyed() || !windowNeedsAttention(win)) return
      if (!Notification.isSupported()) return
      const { tag, title, body } = payload
      open.get(tag)?.close()
      const note = new Notification({ title, body, icon: image })
      note.on('click', () => input.show())
      note.on('close', () => {
        if (open.get(tag) === note) open.delete(tag)
      })
      open.set(tag, note)
      note.show()
    },
    close: (tag): void => {
      if (typeof tag !== 'string') return
      open.get(tag)?.close()
      open.delete(tag)
    },
  }
}
