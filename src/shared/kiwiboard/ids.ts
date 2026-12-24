export const newBoardId = (): string => {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const newDotId = (): string => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return newBoardId()
}

export const nowMs = (): number => Date.now()
