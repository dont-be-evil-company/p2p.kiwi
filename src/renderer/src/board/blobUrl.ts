export const bytesToBlobUrl = (bytes: Uint8Array, type: string): string => {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(new Blob([copy], { type }))
}
