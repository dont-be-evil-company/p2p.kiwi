export type ConfidenceMaskLike = {
  getAsFloat32Array?: () => Float32Array
  width: number
  height: number
}

export type CategoryMaskLike = {
  getAsUint8Array?: () => Uint8Array
  width: number
  height: number
}

export const selectPersonConfidenceMask = <T>(masks: T[] | undefined): T | undefined => {
  if (!masks?.length) return undefined
  if (masks.length === 1) return masks[0]
  return masks[1] ?? masks[0]
}

export const personAlphaFromConfidence = (
  values: Float32Array,
  previous: Float32Array | null,
): { alpha: Uint8ClampedArray; smoothed: Float32Array } => {
  const smoothed = new Float32Array(values.length)
  const alpha = new Uint8ClampedArray(values.length)
  const prior = previous && previous.length === values.length ? previous : values
  for (let i = 0; i < values.length; i++) {
    const mixed = prior[i] * 0.35 + values[i] * 0.65
    smoothed[i] = mixed
    alpha[i] = Math.max(0, Math.min(255, Math.round(mixed * 255)))
  }
  return { alpha, smoothed }
}

export const personAlphaFromCategory = (values: Uint8Array): Uint8ClampedArray => {
  const alpha = new Uint8ClampedArray(values.length)
  for (let i = 0; i < values.length; i++) {
    alpha[i] = values[i] === 255 ? 0 : 255
  }
  return alpha
}
