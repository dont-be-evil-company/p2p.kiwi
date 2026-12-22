export const createLogicalStream = (): MediaStream => {
  if (typeof MediaStream === 'function') return new MediaStream()
  const tracks: MediaStreamTrack[] = []
  const stream = {
    id: `logical-${Math.random().toString(36).slice(2)}`,
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
    getVideoTracks: () => tracks.filter((track) => track.kind === 'video'),
    addTrack: (track: MediaStreamTrack) => {
      if (!tracks.includes(track)) tracks.push(track)
    },
    removeTrack: (track: MediaStreamTrack) => {
      const index = tracks.indexOf(track)
      if (index >= 0) tracks.splice(index, 1)
    },
  }
  return stream as unknown as MediaStream
}

export const stopStreamTracks = (stream: MediaStream | null | undefined): void => {
  if (!stream) return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // ignore
    }
  }
}

export const replaceStreamTrack = (
  stream: MediaStream,
  next: MediaStreamTrack | null,
  kind: 'audio' | 'video',
): void => {
  const current = kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks()
  for (const track of current) {
    if (track !== next) stream.removeTrack(track)
  }
  if (
    next &&
    !current.includes(next) &&
    !(kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks()).includes(next)
  ) {
    stream.addTrack(next)
  }
}

export const liveTrack = (
  stream: MediaStream | null | undefined,
  kind: 'audio' | 'video',
): MediaStreamTrack | null => {
  if (!stream) return null
  const tracks = kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks()
  return tracks.find((track) => track.readyState !== 'ended') ?? tracks[0] ?? null
}

export const isExclusiveDeviceError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'NotReadableError' ||
    error.name === 'AbortError' ||
    error.name === 'TrackStartError')
