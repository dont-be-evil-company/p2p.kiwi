import { describe, expect, it } from 'vitest'
import { planOsNotifications, type OsNotice } from './osNotify'

const notice = (tag: string): OsNotice => ({ tag, title: tag, body: 'body' })

describe('planOsNotifications', () => {
  it('shows a new tag once and closes it when the prompt is gone', () => {
    const first = planOsNotifications(new Map(), 'call:', [notice('call:1')])
    expect(first.show.map((item) => item.tag)).toEqual(['call:1'])
    expect(first.close).toEqual([])

    const open = new Map([['call:1', { title: 'call:1', body: 'body' }]])
    const repeat = planOsNotifications(open, 'call:', [notice('call:1')])
    expect(repeat.show).toEqual([])
    expect(repeat.close).toEqual([])

    const cleared = planOsNotifications(open, 'call:', [])
    expect(cleared.close).toEqual(['call:1'])
    expect(cleared.show).toEqual([])
  })

  it('leaves other prefixes alone', () => {
    const open = new Map([['vote:1', { title: 'vote:1', body: 'body' }]])
    const plan = planOsNotifications(open, 'call:', [])
    expect(plan.close).toEqual([])
  })
})
