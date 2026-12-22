import type { CameraEffect } from '../types'
import type { QualityProfile } from './performance'

export type CompositeFrame = {
  source: CanvasImageSource
  mask: CanvasImageSource | null
  width: number
  height: number
  effect: CameraEffect
  background: CanvasImageSource | null
}

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)

export const outputSizeFor = (
  sourceWidth: number,
  sourceHeight: number,
  profile: QualityProfile,
): { width: number; height: number } => {
  const height = Math.min(profile.outputHeight, sourceHeight || profile.outputHeight)
  const width = even((sourceWidth || 1280) * (height / (sourceHeight || 720)))
  return { width, height: even(height) }
}

export class CameraCompositor {
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private backgroundBitmap: ImageBitmap | null = null

  constructor() {
    this.canvas = document.createElement('canvas')
    const ctx = this.canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('camera compositor unavailable')
    this.ctx = ctx
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
  }

  async setBackgroundImage(blob: Blob | null): Promise<void> {
    this.backgroundBitmap?.close()
    this.backgroundBitmap = blob ? await createImageBitmap(blob) : null
  }

  drawPlaceholder(): void {
    this.ctx.fillStyle = '#1c1c20'
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
  }

  draw(frame: CompositeFrame, blurPx: number): void {
    const { width, height } = frame
    this.resize(width, height)
    this.ctx.save()
    this.ctx.clearRect(0, 0, width, height)
    if (frame.effect.mode === 'image' && (frame.background || this.backgroundBitmap)) {
      this.drawCover(frame.background ?? this.backgroundBitmap!, width, height)
    } else if (frame.effect.mode === 'blur') {
      this.ctx.filter = `blur(${blurPx}px)`
      this.ctx.drawImage(frame.source, 0, 0, width, height)
      this.ctx.filter = 'none'
    } else {
      this.ctx.drawImage(frame.source, 0, 0, width, height)
    }

    if (frame.mask && frame.effect.mode !== 'none') {
      this.ctx.globalCompositeOperation = 'destination-in'
      this.ctx.drawImage(frame.mask, 0, 0, width, height)
      this.ctx.globalCompositeOperation = 'destination-over'
      if (frame.effect.mode === 'image' && (frame.background || this.backgroundBitmap)) {
        this.drawCover(frame.background ?? this.backgroundBitmap!, width, height)
      } else if (frame.effect.mode === 'blur') {
        this.ctx.filter = `blur(${blurPx}px)`
        this.ctx.drawImage(frame.source, 0, 0, width, height)
        this.ctx.filter = 'none'
      }
      this.ctx.globalCompositeOperation = 'source-over'
    }
    this.ctx.restore()
  }

  captureTrack(fps: number): MediaStreamTrack {
    const stream = this.canvas.captureStream(fps)
    const track = stream.getVideoTracks()[0]
    if (!track) throw new Error('processed camera track missing')
    return track
  }

  dispose(): void {
    this.backgroundBitmap?.close()
    this.backgroundBitmap = null
  }

  private drawCover(image: CanvasImageSource, width: number, height: number): void {
    const imageWidth = 'width' in image ? Number(image.width) : width
    const imageHeight = 'height' in image ? Number(image.height) : height
    const scale = Math.max(width / Math.max(1, imageWidth), height / Math.max(1, imageHeight))
    const drawWidth = imageWidth * scale
    const drawHeight = imageHeight * scale
    this.ctx.drawImage(
      image,
      (width - drawWidth) / 2,
      (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
    )
  }
}
