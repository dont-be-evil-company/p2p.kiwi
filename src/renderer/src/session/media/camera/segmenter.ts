import type { CameraEffect, EffectiveCameraQuality } from '../types'
import type { CameraEffectProcessor } from './cameraEffects'
import { CameraCompositor, outputSizeFor } from './compositor'
import {
  personAlphaFromCategory,
  personAlphaFromConfidence,
  selectPersonConfidenceMask,
} from './personMask'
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
    mountVideo()
    video.srcObject = sourceStream
    await video.play().catch(() => undefined)
    await waitForVideo()
    previousMask = null
  }

  const ensureSegmenter = async (): Promise<void> => {
    if (segmenter) return
    try {
      segmenter = await createSegmenter('GPU')
    } catch (gpuError) {
      try {
        segmenter = await createSegmenter('CPU')
        quality = quality === 'high' ? 'medium' : quality
      } catch (cpuError) {
        const gpuMessage = gpuError instanceof Error ? gpuError.message : String(gpuError)
        const cpuMessage = cpuError instanceof Error ? cpuError.message : String(cpuError)
        throw new Error(`camera segmenter unavailable (gpu: ${gpuMessage}; cpu: ${cpuMessage})`)
      }
    }
  }

  const mountVideo = (): void => {
    if (video.isConnected) return
    video.setAttribute('aria-hidden', 'true')
    video.style.position = 'fixed'
    video.style.left = '-9999px'
    video.style.top = '0'
    video.style.width = '1px'
    video.style.height = '1px'
    video.style.opacity = '0'
    video.style.pointerEvents = 'none'
    document.body?.appendChild(video)
  }

  const waitForVideo = async (): Promise<void> => {
    if (video.readyState >= 2 && video.videoWidth > 0) return
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        video.removeEventListener('loadeddata', finish)
        video.removeEventListener('playing', finish)
        resolve()
      }
      video.addEventListener('loadeddata', finish)
      video.addEventListener('playing', finish)
      window.setTimeout(finish, 1500)
    })
  }

  const drawSourceFrame = (size: { width: number; height: number }): void => {
    compositor.draw(
      {
        source: video,
        mask: null,
        width: size.width,
        height: size.height,
        effect: { mode: 'none' },
        background: null,
      },
      0,
    )
  }

  const maskFromResult = (
    result: ReturnType<SegmenterHandle['segmentForVideo']>,
  ): ImageData | null => {
    if (!maskCtx) return null
    const confidence = selectPersonConfidenceMask(result.confidenceMasks)
    if (confidence?.getAsFloat32Array) {
      const values = confidence.getAsFloat32Array()
      maskCanvas.width = confidence.width
      maskCanvas.height = confidence.height
      const image = maskCtx.createImageData(confidence.width, confidence.height)
      const { alpha, smoothed } = personAlphaFromConfidence(values, previousMask)
      for (let i = 0; i < alpha.length; i++) {
        image.data[i * 4] = 255
        image.data[i * 4 + 1] = 255
        image.data[i * 4 + 2] = 255
        image.data[i * 4 + 3] = alpha[i]
      }
      previousMask = smoothed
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
      const alpha = personAlphaFromCategory(values)
      for (let i = 0; i < alpha.length; i++) {
        image.data[i * 4 + 3] = alpha[i]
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
    const videoReady = video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0
    if (!videoReady) {
      raf = window.setTimeout(drawFrame, Math.round(1000 / profile.outputFps)) as unknown as number
      return
    }
    if (effect.mode === 'none' || !segmenter) {
      drawSourceFrame(size)
    } else if (!inFlight) {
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
        drawSourceFrame(size)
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
      video.remove()
      compositor.dispose()
      previousMask = null
    },
  }
}
