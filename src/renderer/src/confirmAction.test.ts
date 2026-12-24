import { describe, expect, it } from 'vitest'
import { confirmAction, confirmActionState } from './confirmAction.svelte'

describe('confirmAction', () => {
  it('resolves true or false from the modal answer', async () => {
    const first = confirmAction({
      message: 'Delete this file?',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    })
    expect(confirmActionState.current?.message).toBe('Delete this file?')
    confirmActionState.answer(true)
    await expect(first).resolves.toBe(true)

    const second = confirmAction({
      message: 'Remove contact?',
      confirmLabel: 'Remove',
      cancelLabel: 'Cancel',
      danger: true,
    })
    confirmActionState.answer(false)
    await expect(second).resolves.toBe(false)
    expect(confirmActionState.current).toBeNull()
  })

  it('keeps the first prompt open when another confirm is asked', async () => {
    const first = confirmAction({
      message: 'Accept this device key?',
      confirmLabel: 'Accept',
      cancelLabel: 'Cancel',
    })
    const second = confirmAction({
      message: 'Delete this file?',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    })
    expect(confirmActionState.current?.message).toBe('Accept this device key?')
    confirmActionState.answer(true)
    await expect(first).resolves.toBe(true)
    expect(confirmActionState.current?.message).toBe('Delete this file?')
    confirmActionState.answer(false)
    await expect(second).resolves.toBe(false)
    expect(confirmActionState.current).toBeNull()
  })
})
