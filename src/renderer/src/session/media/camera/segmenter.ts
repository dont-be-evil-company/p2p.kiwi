import type { CameraEffect, EffectiveCameraQuality } from '../types'
import type { CameraEffectProcessor } from './cameraEffects'
import { CameraCompositor, outputSizeFor } from './compositor'
import { QUALITY_PROFILES } from './performance'

type SegmenterHandle = {
  segmentForVideo: (
    video: HTMLVideoElement,
    timestamp: number,
  ) => {
    confidenceMasks?: Array<{
      getAsFloat32Array?: () => Float32Array
      width: number
      height: number
      close?: () => void
    }>
    categoryMask?: {
      getAsUint8Array?: () => Uint8Array
      width: number
      height: number
      close?: () => void
    }
    close?: () => void
  }
  close: () => void
}

const assetUrl = (path: string): string => new URL(path, window.location.href).toString()

const MEDIAPIPE_ROOT = './mediapipe'

let visionModule: typeof import('@mediapipe/tasks-vision') | null = null

const loadVision = async (): Promise<typeof import('@mediapipe/tasks-vision')> => {
  if (!visionModule) visionModule = await import('@mediapipe/tasks-vision')
  return visionModule
}

const createSegmenter = async (delegate: 'GPU' | 'CPU'): Promise<SegmenterHandle> => {
  const vision = await loadVision()
  const fileset = await vision.FilesetResolver.forVisionTasks(assetUrl(`${MEDIAPIPE_ROOT}/wasm`))
  return vision.ImageSegmenter.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: assetUrl(`${MEDIAPIPE_ROOT}/selfie_segmenter_landscape.tflite`),
      delegate,
    },
    runningMode: 'VIDEO',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  }) as unknown as SegmenterHandle
}

export const createCameraEffectProcessor = async (): Promise<CameraEffectProcessor> => {
  const compositor = new CameraCompositor()
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.autoplay = true
  const maskCanvas = document.createElement('canvas')
  const maskCtx = maskCanvas.getContext('2d')
  let segmenter: SegmenterHandle | null = null
  let sourceTrack: MediaStreamTrack | null = null
  let sourceStream: MediaStream | null = null
  let outputTrack: MediaStreamTrack | null = null
  let effect: CameraEffect = { mode: 'none' }
  let quality: EffectiveCameraQuality = 'medium'
  let running = false
  let inFlight = false
  let raf = 0
  let lastTimestamp = 0
  let previousMask: Float32Array | null = null

  const attachSource = async (track: MediaStreamTrack): Promise<void> => {
    sourceTrack = track
    sourceStream = new MediaStream([track])
    video.srcObject = sourceStream
    await video.play().catch(() => undefined)
    previousMask = null
  }

  const ensureSegmenter = async (): Promise<void> => {
    if (segmenter) return
    try {
      segmenter = await createSegmenter('GPU')
    } catch {
      segmenter = await createSegmenter('CPU')
      quality = quality === 'high' ? 'medium' : quality
    }
  }

  const maskFromResult = (
    result: ReturnType<SegmenterHandle['segmentForVideo']>,
  ): ImageData | null => {
    if (!maskCtx) return null
    const confidence = result.confidenceMasks?.[1] ?? result.confidenceMasks?.[0]
    if (confidence?.getAsFloat32Array) {
      const values = confidence.getAsFloat32Array()
      maskCanvas.width = confidence.width
      maskCanvas.height = confidence.height
      const image = maskCtx.createImageData(confidence.width, confidence.height)
      const smoothed = previousMask && previousMask.length === values.length ? previousMask : values
      for (let i = 0; i < values.length; i++) {
        const mixed = smoothed[i] * 0.35 + values[i] * 0.65
        const alpha = Math.max(0, Math.min(255, Math.round(mixed * 255)))
        image.data[i * 4] = 255
        image.data[i * 4 + 1] = 255
        image.data[i * 4 + 2] = 255
        image.data[i * 4 + 3] = alpha
        values[i] = mixed
      }
      previousMask = Float32Array.from(values)
      maskCtx.putImageData(image, 0, 0)
      confidence.close?.()
      return image
    }
    const category = result.categoryMask
    if (category?.getAsUint8Array) {
      const values = category.getAsUint8Array()
      maskCanvas.width = category.width
      maskCanvas.height = category.height
      const image = maskCtx.createImageData(category.width, category.height)
      for (let i = 0; i < values.length; i++) {
        const alpha = values[i] === 0 ? 0 : 255
        image.data[i * 4 + 3] = alpha
      }
      maskCtx.putImageData(image, 0, 0)
      category.close?.()
      return image
    }
    return null
  }

  const drawFrame = (): void => {
    if (!running || !sourceTrack) return
    const profile = QUALITY_PROFILES[quality]
    const size = outputSizeFor(video.videoWidth, video.videoHeight, profile)
    compositor.resize(size.width, size.height)
    if (effect.mode === 'none') {
      compositor.draw(
        {
          source: video,
          mask: null,
          width: size.width,
          height: size.height,
          effect,
          background: null,
        },
        0,
      )
    } else if (!inFlight && segmenter && video.readyState >= 2) {
      inFlight = true
      const timestamp = Math.max(lastTimestamp + 1, Math.round(performance.now()))
      lastTimestamp = timestamp
      try {
        const result = segmenter.segmentForVideo(video, timestamp)
        const mask = maskFromResult(result)
        result.close?.()
        compositor.draw(
          {
            source: video,
            mask: mask ? maskCanvas : null,
            width: size.width,
            height: size.height,
            effect,
            background: null,
          },
          effect.mode === 'blur' ? (effect.strength === 'strong' ? 18 : 8) * profile.blurPasses : 0,
        )
      } catch {
        compositor.drawPlaceholder()
      } finally {
        inFlight = false
      }
    }
    raf = window.setTimeout(drawFrame, Math.round(1000 / profile.outputFps)) as unknown as number
  }

  return {
    async start(source, nextEffect, nextQuality) {
      effect = nextEffect
      quality = nextQuality
      await attachSource(source)
      if (effect.mode !== 'none') await ensureSegmenter()
      running = true
      drawFrame()
      outputTrack = compositor.captureTrack(QUALITY_PROFILES[quality].outputFps)
      return outputTrack
    },
    async setSource(source) {
      await attachSource(source)
    },
    async setEffect(next) {
      effect = next
      if (effect.mode !== 'none') await ensureSegmenter()
    },
    setQuality(next) {
      quality = next
    },
    async setBackground(blob) {
      await compositor.setBackgroundImage(blob)
    },
    async stop() {
      running = false
      if (raf) window.clearTimeout(raf)
      raf = 0
      segmenter?.close()
      segmenter = null
      outputTrack?.stop()
      outputTrack = null
      video.srcObject = null
      compositor.dispose()
      previousMask = null
    },
  }
}
