import type { ShapeDot, ShapeKind } from '../../../shared/kiwiboard/types'

export type Point = { x: number; y: number }

export type DrawableShape = {
  id?: string
  shape: ShapeKind
  x: number
  y: number
  w: number
  h: number
  points?: number[]
  text?: string
  stroke: string
  fill: string
  strokeWidth: number
}

export type MeasureText = (text: string, fontSize: number) => number

export const SNAP_DISTANCE = 12
export const HANDLE_RADIUS = 8
export const MIN_SHAPE_SIZE = 8
export const TEXT_DEFAULT_WIDTH = 180
export const TEXT_DEFAULT_HEIGHT = 56
export const TEXT_CLICK_THRESHOLD = 12

export type BoxHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export type LinearHandle = 'start' | 'end'
export type ShapeHandle = BoxHandle | LinearHandle

export type HandlePoint = { id: ShapeHandle; x: number; y: number }

export const isLinear = (shape: string): boolean => shape === 'line' || shape === 'arrow'

export const isLabeled = (shape: ShapeKind): boolean =>
  shape === 'rect' || shape === 'ellipse' || shape === 'diamond' || shape === 'text'

export const isBoxShape = (shape: string): boolean =>
  shape === 'rect' ||
  shape === 'ellipse' ||
  shape === 'diamond' ||
  shape === 'text' ||
  shape === 'image' ||
  shape === 'freehand'

export const labelPad = (shape: ShapeKind): number => (shape === 'text' ? 4 : 10)

export const shapeBounds = (
  shape: DrawableShape,
): { x: number; y: number; w: number; h: number } => {
  if (shape.shape === 'freehand' && shape.points && shape.points.length >= 2) {
    let minX = shape.points[0]
    let minY = shape.points[1]
    let maxX = minX
    let maxY = minY
    for (let i = 2; i < shape.points.length; i += 2) {
      minX = Math.min(minX, shape.points[i])
      minY = Math.min(minY, shape.points[i + 1])
      maxX = Math.max(maxX, shape.points[i])
      maxY = Math.max(maxY, shape.points[i + 1])
    }
    return { x: minX, y: minY, w: Math.max(8, maxX - minX), h: Math.max(8, maxY - minY) }
  }
  if (isLinear(shape.shape)) {
    const x = Math.min(shape.x, shape.x + shape.w)
    const y = Math.min(shape.y, shape.y + shape.h)
    return {
      x,
      y,
      w: Math.max(8, Math.abs(shape.w)),
      h: Math.max(8, Math.abs(shape.h)),
    }
  }
  return {
    x: shape.w < 0 ? shape.x + shape.w : shape.x,
    y: shape.h < 0 ? shape.y + shape.h : shape.y,
    w: Math.max(8, Math.abs(shape.w)),
    h: Math.max(8, Math.abs(shape.h)),
  }
}

const distToSegment = (
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number => {
  const dx = x2 - x1
  const dy = y2 - y1
  const length = dx * dx + dy * dy
  if (length === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

export const hitShape = (shape: DrawableShape, x: number, y: number): boolean => {
  if (isLinear(shape.shape)) {
    return distToSegment(x, y, shape.x, shape.y, shape.x + shape.w, shape.y + shape.h) <= 8
  }
  if (shape.shape === 'freehand' && shape.points && shape.points.length >= 4) {
    for (let i = 2; i < shape.points.length; i += 2) {
      if (
        distToSegment(
          x,
          y,
          shape.points[i - 2],
          shape.points[i - 1],
          shape.points[i],
          shape.points[i + 1],
        ) <= 8
      ) {
        return true
      }
    }
    return false
  }
  const box = shapeBounds(shape)
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h
}

export const wrapText = (
  text: string,
  maxWidth: number,
  measure: MeasureText,
  fontSize: number,
): string[] => {
  const paragraphs = text.split('\n')
  const lines: string[] = []
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      lines.push('')
      continue
    }
    let current = words[0]
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`
      if (measure(next, fontSize) <= maxWidth) current = next
      else {
        lines.push(current)
        current = words[i]
      }
    }
    lines.push(current)
  }
  return lines
}

export const textBoxFromDrag = (
  start: Point,
  current: Point,
): { x: number; y: number; w: number; h: number } => {
  const draggedW = Math.abs(current.x - start.x)
  const draggedH = Math.abs(current.y - start.y)
  if (draggedW < TEXT_CLICK_THRESHOLD && draggedH < TEXT_CLICK_THRESHOLD) {
    return {
      x: start.x - TEXT_DEFAULT_WIDTH / 2,
      y: start.y - TEXT_DEFAULT_HEIGHT / 2,
      w: TEXT_DEFAULT_WIDTH,
      h: TEXT_DEFAULT_HEIGHT,
    }
  }
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    w: Math.max(MIN_SHAPE_SIZE, draggedW),
    h: Math.max(MIN_SHAPE_SIZE, draggedH),
  }
}

export const fitLabel = (
  text: string,
  width: number,
  height: number,
  measure: MeasureText,
  minSize = 8,
  maxSize = 96,
): { fontSize: number; lines: string[] } => {
  const innerW = Math.max(8, width)
  const innerH = Math.max(8, height)
  for (let size = maxSize; size >= minSize; size -= 1) {
    const lines = wrapText(text, innerW, measure, size)
    const blockH = lines.length * size * 1.2
    const widest = Math.max(0, ...lines.map((line) => measure(line, size)))
    if (blockH <= innerH && widest <= innerW) return { fontSize: size, lines }
  }
  return { fontSize: minSize, lines: wrapText(text, innerW, measure, minSize) }
}

const drawArrowHead = (
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void => {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const size = 12
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 7), y2 - size * Math.sin(angle - Math.PI / 7))
  ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 7), y2 - size * Math.sin(angle + Math.PI / 7))
  ctx.closePath()
  ctx.fill()
}

export const drawShape = (
  ctx: CanvasRenderingContext2D,
  shape: DrawableShape,
  measure: MeasureText = (text, fontSize) => {
    ctx.font = `${fontSize}px sans-serif`
    return ctx.measureText(text).width
  },
): void => {
  const box = shapeBounds(shape)
  ctx.lineWidth = shape.strokeWidth
  ctx.strokeStyle = shape.stroke
  ctx.fillStyle = shape.fill === 'transparent' ? 'rgba(0,0,0,0)' : shape.fill
  ctx.beginPath()
  if (shape.shape === 'ellipse') {
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2)
  } else if (shape.shape === 'diamond') {
    ctx.moveTo(box.x + box.w / 2, box.y)
    ctx.lineTo(box.x + box.w, box.y + box.h / 2)
    ctx.lineTo(box.x + box.w / 2, box.y + box.h)
    ctx.lineTo(box.x, box.y + box.h / 2)
    ctx.closePath()
  } else if (isLinear(shape.shape)) {
    ctx.moveTo(shape.x, shape.y)
    ctx.lineTo(shape.x + shape.w, shape.y + shape.h)
  } else if (shape.shape === 'freehand' && shape.points && shape.points.length >= 2) {
    ctx.moveTo(shape.points[0], shape.points[1])
    for (let i = 2; i < shape.points.length; i += 2) {
      ctx.lineTo(shape.points[i], shape.points[i + 1])
    }
  } else if (shape.shape !== 'text') {
    ctx.rect(box.x, box.y, box.w, box.h)
  }
  if (!isLinear(shape.shape) && shape.shape !== 'freehand' && shape.shape !== 'text') ctx.fill()
  if (shape.shape !== 'text') ctx.stroke()
  if (shape.shape === 'arrow') {
    ctx.fillStyle = shape.stroke
    drawArrowHead(ctx, shape.x, shape.y, shape.x + shape.w, shape.y + shape.h)
  }
  if (shape.text && isLabeled(shape.shape)) {
    const pad = labelPad(shape.shape)
    const fitted = fitLabel(shape.text, box.w - pad * 2, box.h - pad * 2, measure)
    ctx.fillStyle = shape.stroke
    ctx.font = `${fitted.fontSize}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const lineH = fitted.fontSize * 1.2
    const startY = box.y + box.h / 2 - ((fitted.lines.length - 1) * lineH) / 2
    fitted.lines.forEach((line, index) => {
      ctx.fillText(line, box.x + box.w / 2, startY + index * lineH)
    })
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

export const nearestEdgePoint = (shape: DrawableShape, px: number, py: number): Point => {
  const box = shapeBounds(shape)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  if (shape.shape === 'ellipse') {
    const angle = Math.atan2(py - cy, px - cx)
    return { x: cx + (box.w / 2) * Math.cos(angle), y: cy + (box.h / 2) * Math.sin(angle) }
  }
  if (shape.shape === 'diamond') {
    const dx = px - cx
    const dy = py - cy
    const scale = Math.abs(dx) / (box.w / 2) + Math.abs(dy) / (box.h / 2) || 1
    return { x: cx + dx / scale, y: cy + dy / scale }
  }
  const left = Math.abs(px - box.x)
  const right = Math.abs(px - (box.x + box.w))
  const top = Math.abs(py - box.y)
  const bottom = Math.abs(py - (box.y + box.h))
  const nearest = Math.min(left, right, top, bottom)
  if (nearest === left) return { x: box.x, y: clamp(py, box.y, box.y + box.h) }
  if (nearest === right) return { x: box.x + box.w, y: clamp(py, box.y, box.y + box.h) }
  if (nearest === top) return { x: clamp(px, box.x, box.x + box.w), y: box.y }
  return { x: clamp(px, box.x, box.x + box.w), y: box.y + box.h }
}

export const distanceToShape = (shape: DrawableShape, px: number, py: number): number => {
  if (hitShape(shape, px, py)) return 0
  const edge = nearestEdgePoint(shape, px, py)
  return Math.hypot(px - edge.x, py - edge.y)
}

export const findSnapTarget = (
  shapes: DrawableShape[],
  px: number,
  py: number,
  ignoreId?: string,
  threshold = SNAP_DISTANCE,
): { shape: DrawableShape; point: Point } | null => {
  let best: { shape: DrawableShape; point: Point; distance: number } | null = null
  for (const shape of shapes) {
    if (shape.id && shape.id === ignoreId) continue
    if (isLinear(shape.shape) || shape.shape === 'freehand') continue
    const distance = distanceToShape(shape, px, py)
    if (distance > threshold) continue
    if (!best || distance < best.distance) {
      best = { shape, point: nearestEdgePoint(shape, px, py), distance }
    }
  }
  return best ? { shape: best.shape, point: best.point } : null
}

export type ShapeAnchor = { nx: number; ny: number }

export const pointToAnchor = (shape: DrawableShape, point: Point): ShapeAnchor => {
  const box = shapeBounds(shape)
  return {
    nx: box.w === 0 ? 0.5 : (point.x - box.x) / box.w,
    ny: box.h === 0 ? 0.5 : (point.y - box.y) / box.h,
  }
}

export const anchorToPoint = (shape: DrawableShape, anchor: ShapeAnchor): Point => {
  const box = shapeBounds(shape)
  return nearestEdgePoint(shape, box.x + anchor.nx * box.w, box.y + anchor.ny * box.h)
}

const boundEndPoint = (
  target: ShapeDot,
  anchor: ShapeAnchor | undefined,
  fallbackX: number,
  fallbackY: number,
): Point =>
  anchor ? anchorToPoint(target, anchor) : nearestEdgePoint(target, fallbackX, fallbackY)

export const reboundLinear = (
  line: ShapeDot,
  shapes: Record<string, ShapeDot | undefined>,
): { x: number; y: number; w: number; h: number } => {
  let x1 = line.x
  let y1 = line.y
  let x2 = line.x + line.w
  let y2 = line.y + line.h
  const from = line.fromId ? shapes[line.fromId] : undefined
  const to = line.toId ? shapes[line.toId] : undefined
  if (from) {
    const point = boundEndPoint(from, line.fromAnchor, x2, y2)
    x1 = point.x
    y1 = point.y
  }
  if (to) {
    const point = boundEndPoint(to, line.toAnchor, x1, y1)
    x2 = point.x
    y2 = point.y
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export const translateShape = (
  shape: ShapeDot,
  dx: number,
  dy: number,
): Pick<ShapeDot, 'x' | 'y' | 'points'> => ({
  x: shape.x + dx,
  y: shape.y + dy,
  points: shape.points?.map((value, index) => (index % 2 === 0 ? value + dx : value + dy)),
})

export const shapeHandles = (shape: DrawableShape): HandlePoint[] => {
  if (isLinear(shape.shape)) {
    return [
      { id: 'start', x: shape.x, y: shape.y },
      { id: 'end', x: shape.x + shape.w, y: shape.y + shape.h },
    ]
  }
  const box = shapeBounds(shape)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  return [
    { id: 'nw', x: box.x, y: box.y },
    { id: 'n', x: cx, y: box.y },
    { id: 'ne', x: box.x + box.w, y: box.y },
    { id: 'e', x: box.x + box.w, y: cy },
    { id: 'se', x: box.x + box.w, y: box.y + box.h },
    { id: 's', x: cx, y: box.y + box.h },
    { id: 'sw', x: box.x, y: box.y + box.h },
    { id: 'w', x: box.x, y: cy },
  ]
}

export const hitHandle = (
  shape: DrawableShape,
  x: number,
  y: number,
  radius = HANDLE_RADIUS,
): ShapeHandle | null => {
  let best: { id: ShapeHandle; distance: number } | null = null
  for (const handle of shapeHandles(shape)) {
    const distance = Math.hypot(x - handle.x, y - handle.y)
    if (distance > radius) continue
    if (!best || distance < best.distance) best = { id: handle.id, distance }
  }
  return best?.id ?? null
}

const movesWest = (handle: BoxHandle): boolean =>
  handle === 'nw' || handle === 'w' || handle === 'sw'
const movesEast = (handle: BoxHandle): boolean =>
  handle === 'ne' || handle === 'e' || handle === 'se'
const movesNorth = (handle: BoxHandle): boolean =>
  handle === 'nw' || handle === 'n' || handle === 'ne'
const movesSouth = (handle: BoxHandle): boolean =>
  handle === 'sw' || handle === 's' || handle === 'se'

export const resizeBox = (
  shape: DrawableShape,
  handle: BoxHandle,
  px: number,
  py: number,
  minSize = MIN_SHAPE_SIZE,
): { x: number; y: number; w: number; h: number } => {
  const box = shapeBounds(shape)
  let left = box.x
  let top = box.y
  let right = box.x + box.w
  let bottom = box.y + box.h
  if (movesWest(handle)) left = px
  if (movesEast(handle)) right = px
  if (movesNorth(handle)) top = py
  if (movesSouth(handle)) bottom = py
  if (right - left < minSize) {
    if (movesWest(handle)) left = right - minSize
    else right = left + minSize
  }
  if (bottom - top < minSize) {
    if (movesNorth(handle)) top = bottom - minSize
    else bottom = top + minSize
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export const scaleFreehand = (
  shape: DrawableShape,
  next: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number; points: number[] } => {
  const box = shapeBounds(shape)
  const sx = box.w === 0 ? 1 : next.w / box.w
  const sy = box.h === 0 ? 1 : next.h / box.h
  const points = (shape.points ?? []).map((value, index) =>
    index % 2 === 0 ? next.x + (value - box.x) * sx : next.y + (value - box.y) * sy,
  )
  return { x: next.x, y: next.y, w: next.w, h: next.h, points }
}

export const moveLinearEndpoint = (
  shape: DrawableShape,
  end: LinearHandle,
  px: number,
  py: number,
): { x: number; y: number; w: number; h: number } => {
  const x1 = end === 'start' ? px : shape.x
  const y1 = end === 'start' ? py : shape.y
  const x2 = end === 'end' ? px : shape.x + shape.w
  const y2 = end === 'end' ? py : shape.y + shape.h
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export const shapeSnapPoints = (shape: DrawableShape): Point[] => {
  if (isLinear(shape.shape) || shape.shape === 'freehand') return []
  const box = shapeBounds(shape)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  if (shape.shape === 'ellipse' || shape.shape === 'diamond') {
    return [
      { x: cx, y: box.y },
      { x: box.x + box.w, y: cy },
      { x: cx, y: box.y + box.h },
      { x: box.x, y: cy },
    ]
  }
  return [
    { x: box.x, y: box.y },
    { x: cx, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: cy },
    { x: box.x + box.w, y: box.y + box.h },
    { x: cx, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
    { x: box.x, y: cy },
  ]
}

export const nearestSnapPoint = (shape: DrawableShape, point: Point): Point | null => {
  const points = shapeSnapPoints(shape)
  if (points.length === 0) return null
  let best = points[0]
  let bestDistance = Math.hypot(point.x - best.x, point.y - best.y)
  for (let i = 1; i < points.length; i += 1) {
    const distance = Math.hypot(point.x - points[i].x, point.y - points[i].y)
    if (distance < bestDistance) {
      best = points[i]
      bestDistance = distance
    }
  }
  return best
}

export const nearbySnapShapes = (
  shapes: DrawableShape[],
  px: number,
  py: number,
  ignoreId?: string,
  threshold = SNAP_DISTANCE * 3,
): DrawableShape[] =>
  shapes.filter((shape) => {
    if (shape.id && shape.id === ignoreId) return false
    if (isLinear(shape.shape) || shape.shape === 'freehand') return false
    return distanceToShape(shape, px, py) <= threshold
  })

export const handleCursor = (handle: ShapeHandle | null, tool: string): string => {
  if (handle === 'n' || handle === 's') return 'ns-resize'
  if (handle === 'e' || handle === 'w') return 'ew-resize'
  if (handle === 'nw' || handle === 'se') return 'nwse-resize'
  if (handle === 'ne' || handle === 'sw') return 'nesw-resize'
  if (handle === 'start' || handle === 'end') return 'move'
  if (tool === 'pan') return 'grab'
  if (tool === 'select') return 'default'
  return 'crosshair'
}
