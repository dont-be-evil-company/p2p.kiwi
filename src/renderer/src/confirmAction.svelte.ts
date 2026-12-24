export type ConfirmRequest = {
  title?: string
  message: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
}

type QueuedConfirm = {
  request: ConfirmRequest
  resolve: (value: boolean) => void
}

class ConfirmActionState {
  current = $state<ConfirmRequest | null>(null)
  private resolveCurrent: ((value: boolean) => void) | null = null
  private queue: QueuedConfirm[] = []

  ask(request: ConfirmRequest): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.current) {
        this.queue.push({ request, resolve })
        return
      }
      this.open(request, resolve)
    })
  }

  answer(value: boolean): void {
    const resolve = this.resolveCurrent
    this.resolveCurrent = null
    this.current = null
    resolve?.(value)
    const next = this.queue.shift()
    if (next) this.open(next.request, next.resolve)
  }

  private open(request: ConfirmRequest, resolve: (value: boolean) => void): void {
    this.resolveCurrent = resolve
    this.current = request
  }
}

export const confirmActionState = new ConfirmActionState()

export const confirmAction = (request: ConfirmRequest): Promise<boolean> =>
  confirmActionState.ask(request)
