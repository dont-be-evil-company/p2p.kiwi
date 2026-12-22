import { afterEach, describe, expect, it, vi } from 'vitest'
import { CameraCompositor } from './compositor'

type Pixel = [number, number, number, number]

class FakeImage {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Uint8ClampedArray,
  ) {}

  pixel(x: number, y: number): Pixel {
    const index = (y * this.width + x) * 4
    return [this.data[index], this.data[index + 1], this.data[index + 2], this.data[index + 3]]
  }
}

class FakeContext {
  fillStyle = '#000'
  filter = 'none'
  globalCompositeOperation: GlobalCompositeOperation = 'source-over'
  private stack: Array<{ filter: string; op: GlobalCompositeOperation }> = []

  constructor(private readonly canvas: FakeCanvas) {}

  save(): void {
    this.stack.push({ filter: this.filter, op: this.globalCompositeOperation })
  }

  restore(): void {
    const previous = this.stack.pop()
    if (!previous) return
    this.filter = previous.filter
    this.globalCompositeOperation = previous.op
  }

  clearRect(x: number, y: number, width: number, height: number): void {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) this.canvas.setPixel(col, row, [0, 0, 0, 0])
    }
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const color = this.fillStyle === '#1c1c20' ? [28, 28, 32, 255] : [0, 0, 0, 255]
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        this.canvas.setPixel(col, row, color as Pixel)
      }
    }
  }

  drawImage(image: FakeImage, dx: number, dy: number, dw?: number, dh?: number): void {
    const width = dw ?? image.width
    const height = dh ?? image.height
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const src = image.pixel(
          Math.min(image.width - 1, Math.floor((col / width) * image.width)),
          Math.min(image.height - 1, Math.floor((row / height) * image.height)),
        )
        const dest = this.canvas.getPixel(dx + col, dy + row)
        this.canvas.setPixel(dx + col, dy + row, this.blend(dest, src))
      }
    }
  }

  private blend(dest: Pixel, src: Pixel): Pixel {
    if (this.globalCompositeOperation === 'destination-in') {
      const alpha = Math.round((dest[3] * src[3]) / 255)
      return [dest[0], dest[1], dest[2], alpha]
    }
    if (this.globalCompositeOperation === 'destination-over') {
      const destA = dest[3] / 255
      const srcA = src[3] / 255
      const outA = destA + srcA * (1 - destA)
      if (outA === 0) return [0, 0, 0, 0]
      return [
        Math.round((dest[0] * destA + src[0] * srcA * (1 - destA)) / outA),
        Math.round((dest[1] * destA + src[1] * srcA * (1 - destA)) / outA),
        Math.round((dest[2] * destA + src[2] * srcA * (1 - destA)) / outA),
        Math.round(outA * 255),
      ]
    }
    return src
  }
}

class FakeCanvas {
  width = 0
  height = 0
  data = new Uint8ClampedArray()
  private readonly context = new FakeContext(this)

  getContext(): FakeContext {
    this.ensure()
    return this.context
  }

  captureStream(): { getVideoTracks: () => Array<{ id: string }> } {
    return { getVideoTracks: () => [{ id: 'processed' }] }
  }

  pixel(x: number, y: number): Pixel {
    return this.getPixel(x, y)
  }

  getPixel(x: number, y: number): Pixel {
    this.ensure()
    const index = (y * this.width + x) * 4
    return [this.data[index], this.data[index + 1], this.data[index + 2], this.data[index + 3]]
  }

  setPixel(x: number, y: number, pixel: Pixel): void {
    this.ensure()
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const index = (y * this.width + x) * 4
    this.data[index] = pixel[0]
    this.data[index + 1] = pixel[1]
    this.data[index + 2] = pixel[2]
    this.data[index + 3] = pixel[3]
  }

  private ensure(): void {
    const size = Math.max(0, this.width * this.height * 4)
    if (this.data.length !== size) this.data = new Uint8ClampedArray(size)
  }
}

const solid = (width: number, height: number, color: Pixel, person?: Pixel): FakeImage => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = person && x < width / 2 ? person : color
      data.set(pixel, (y * width + x) * 4)
    }
  }
  return new FakeImage(width, height, data)
}

describe('CameraCompositor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const createCompositor = (): { compositor: CameraCompositor; canvas: FakeCanvas } => {
    const canvas = new FakeCanvas()
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag !== 'canvas') throw new Error(`unexpected element ${tag}`)
        return canvas
      },
    })
    return { compositor: new CameraCompositor(), canvas }
  }

  it('keeps the person sharp and replaces only the background image', () => {
    const { compositor, canvas } = createCompositor()
    const source = solid(4, 2, [0, 0, 255, 255], [255, 0, 0, 255])
    const mask = solid(4, 2, [255, 255, 255, 0], [255, 255, 255, 255])
    const background = solid(4, 2, [0, 255, 0, 255])
    compositor.draw(
      {
        source: source as unknown as CanvasImageSource,
        mask: mask as unknown as CanvasImageSource,
        width: 4,
        height: 2,
        effect: { mode: 'image', backgroundId: 'bg' },
        background: background as unknown as CanvasImageSource,
      },
      0,
    )
    expect(canvas.pixel(0, 0)).toEqual([255, 0, 0, 255])
    expect(canvas.pixel(3, 0)).toEqual([0, 255, 0, 255])
  })

  it('keeps the person pixels when blurring the background', () => {
    const { compositor, canvas } = createCompositor()
    const source = solid(4, 2, [0, 0, 255, 255], [255, 0, 0, 255])
    const mask = solid(4, 2, [255, 255, 255, 0], [255, 255, 255, 255])
    compositor.draw(
      {
        source: source as unknown as CanvasImageSource,
        mask: mask as unknown as CanvasImageSource,
        width: 4,
        height: 2,
        effect: { mode: 'blur', strength: 'soft' },
        background: null,
      },
      8,
    )
    expect(canvas.pixel(0, 0)).toEqual([255, 0, 0, 255])
    expect(canvas.pixel(3, 0)[3]).toBe(255)
    expect(canvas.pixel(3, 0)).not.toEqual([255, 0, 0, 255])
  })
})
