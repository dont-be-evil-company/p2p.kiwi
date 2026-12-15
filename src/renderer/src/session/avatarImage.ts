const MAX_AVATAR_URL_LENGTH = 2048

/** An http(s) avatar URL, or nothing when the value is missing or unsafe. */
export const avatarImageUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_AVATAR_URL_LENGTH) return undefined
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  if (url.username || url.password) return undefined
  return trimmed
}
