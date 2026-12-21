/** Convert any CSS color (including DaisyUI oklch) to #rrggbb for window controls. */
export const cssColorToHex = (css: string): string | null => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = css
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

export const isMacTitleBar = (): boolean =>
  typeof window !== 'undefined' && window.KiwiApi?.platform === 'darwin'

export const syncTitleBarColors = (bar: HTMLElement | null): void => {
  if (!bar || typeof window.KiwiApi?.setTitleBarColors !== 'function') return
  const style = getComputedStyle(bar)
  const color = cssColorToHex(style.backgroundColor)
  const symbolColor = cssColorToHex(style.color)
  if (color && symbolColor) void window.KiwiApi.setTitleBarColors({ color, symbolColor })
}

export const watchTitleBarColors = (getBar: () => HTMLElement | null): (() => void) => {
  const sync = (): void => {
    syncTitleBarColors(getBar())
  }
  sync()
  const observer = new MutationObserver(() => requestAnimationFrame(sync))
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })
  const media = matchMedia('(prefers-color-scheme: dark)')
  const onMedia = (): void => {
    requestAnimationFrame(sync)
  }
  media.addEventListener('change', onMedia)
  return () => {
    observer.disconnect()
    media.removeEventListener('change', onMedia)
  }
}
