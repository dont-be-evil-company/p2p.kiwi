export type OsNotice = {
  tag: string
  title: string
  body: string
}

type OpenNotice = {
  title: string
  body: string
}

export const planOsNotifications = (
  open: ReadonlyMap<string, OpenNotice>,
  prefix: string,
  items: readonly OsNotice[],
): { close: string[]; show: OsNotice[] } => {
  const relevant = items.filter((item) => item.tag.startsWith(prefix))
  const next = new Set(relevant.map((item) => item.tag))
  const close = [...open.keys()].filter((tag) => tag.startsWith(prefix) && !next.has(tag))
  const show = relevant.filter((item) => !open.has(item.tag))
  return { close, show }
}

const open = new Map<string, OpenNotice>()

export const syncScopedNotifications = (prefix: string, items: readonly OsNotice[]): void => {
  const plan = planOsNotifications(open, prefix, items)
  for (const tag of plan.close) {
    open.delete(tag)
    window.KiwiApi.closeOsNotification(tag)
  }
  for (const item of plan.show) {
    open.set(item.tag, { title: item.title, body: item.body })
    window.KiwiApi.showOsNotification(item)
  }
}
