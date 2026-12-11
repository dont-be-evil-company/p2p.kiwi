import { describe, expect, it } from 'vitest'
import { eventsWsUrl, isBonjourAuthUrl, isKiwiSdpUrl, parseBonjourAuthCallback } from './urls'

describe('bonjour urls', () => {
  it('accepts a callback with exactly one code and one state', () => {
    const url = 'kiwi://bonjour-auth?code=abc&state=xyz'
    expect(isBonjourAuthUrl(url)).toBe(true)
    expect(isKiwiSdpUrl(url)).toBe(false)
    expect(parseBonjourAuthCallback(url)).toEqual({ code: 'abc', state: 'xyz' })
  })

  it('rejects token callbacks, duplicate params, extra paths, and prefix lookalikes', () => {
    expect(parseBonjourAuthCallback('kiwi://bonjour-auth?token=secret')).toBeNull()
    expect(parseBonjourAuthCallback('kiwi://bonjour-auth?code=a&code=b&state=s')).toBeNull()
    expect(parseBonjourAuthCallback('kiwi://bonjour-auth?code=a&state=s&extra=1')).toBeNull()
    expect(parseBonjourAuthCallback('kiwi://bonjour-auth/extra?code=a&state=s')).toBeNull()
    expect(parseBonjourAuthCallback('kiwi://bonjour-authentication?code=a&state=s')).toBeNull()
    expect(isBonjourAuthUrl('kiwi://h/Kiwi/payload')).toBe(false)
    expect(isKiwiSdpUrl('kiwi://h/Kiwi/payload')).toBe(true)
  })

  it('builds the live events websocket URL', () => {
    expect(eventsWsUrl('https://bonjour.p2p.kiwi/', { token: 'a+b' })).toBe(
      'wss://bonjour.p2p.kiwi/events?token=a%2Bb',
    )
    expect(eventsWsUrl('http://localhost:8787', { token: 'tok' })).toBe(
      'ws://localhost:8787/events?token=tok',
    )
    expect(eventsWsUrl('http://localhost:8787', { desk: 'desk-secret' })).toBe(
      'ws://localhost:8787/events?desk=desk-secret',
    )
  })
})
