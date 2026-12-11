export const isBonjourAuthUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'kiwi:' && parsed.hostname === 'bonjour-auth'
  } catch {
    return false
  }
}

export const isKiwiSdpUrl = (url: string): boolean => {
  if (!url.startsWith('kiwi://') && !url.startsWith('bananas://')) return false
  return !isBonjourAuthUrl(url)
}

export const eventsWsUrl = (
  serverUrl: string,
  auth: { token?: string | null; desk?: string | null },
): string => {
  const base = serverUrl.replace(/\/$/, '')
  const url = new URL(`${base.replace(/^http/, 'ws')}/events`)
  if (auth.token) url.searchParams.set('token', auth.token)
  if (auth.desk) url.searchParams.set('desk', auth.desk)
  return url.toString()
}

/** Strict callback: kiwi://bonjour-auth with exactly one code and one state. */
export const parseBonjourAuthCallback = (url: string): { code: string; state: string } | null => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'kiwi:' || parsed.hostname !== 'bonjour-auth') return null
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null
  const names = [...parsed.searchParams.keys()]
  if (names.length !== 2 || names.some((name) => name !== 'code' && name !== 'state')) return null
  const codes = parsed.searchParams.getAll('code')
  const states = parsed.searchParams.getAll('state')
  if (codes.length !== 1 || states.length !== 1 || !codes[0] || !states[0]) return null
  return { code: codes[0], state: states[0] }
}
