import { describe, expect, it } from 'vitest'
import {
  findSnapTarget,
  fitLabel,
  textBoxFromDrag,
  hitHandle,
  moveLinearEndpoint,
  nearestEdgePoint,
  nearestSnapPoint,
  reboundLinear,
  resizeBox,
  scaleFreehand,
  shapeBounds,
  shapeSnapPoints,
} from './canvasDraw'

const measure = (text: string, fontSize: number): number => text.length * fontSize * 0.6

const rect = {
  id: 'box',
  shape: 'rect' as const,
  x: 0,
  y: 0,
  w: 100,
  h: 80,
  stroke: '#fff',
  fill: 'transparent',
  strokeWidth: 2,
}

describe('canvasDraw helpers', () => {
  it('snaps to the nearest edge of a nearby rectangle', () => {
    const snap = findSnapTarget([rect], 108, 40)
    expect(snap?.shape.id).toBe('box')
    expect(snap?.point).toEqual({ x: 100, y: 40 })
    expect(nearestEdgePoint(rect, 50, -4)).toEqual({ x: 50, y: 0 })
  })

  it('shrinks label text until it fits the container', () => {
    const fitted = fitLabel('Hello canvas', 60, 24, measure)
    expect(fitted.fontSize).toBeLessThan(42)
    expect(fitted.lines.join(' ').length).toBeGreaterThan(0)
    const large = fitLabel('Hi', 240, 120, measure)
    expect(large.fontSize).toBeGreaterThan(fitted.fontSize)
    const box = shapeBounds({
      shape: 'arrow',
      x: 40,
      y: 40,
      w: -20,
      h: -10,
      stroke: '#fff',
      fill: 'transparent',
      strokeWidth: 2,
    })
    expect(box).toEqual({ x: 20, y: 30, w: 20, h: 10 })
  })

  it('uses a readable default box for a text click and keeps a dragged box', () => {
    expect(textBoxFromDrag({ x: 40, y: 40 }, { x: 42, y: 41 })).toEqual({
      x: 40 - 90,
      y: 40 - 28,
      w: 180,
      h: 56,
    })
    expect(textBoxFromDrag({ x: 10, y: 20 }, { x: 110, y: 80 })).toEqual({
      x: 10,
      y: 20,
      w: 100,
      h: 60,
    })
  })

  it('resizes a box from a corner handle and hits that handle', () => {
    expect(hitHandle(rect, 100, 80)).toBe('se')
    expect(resizeBox(rect, 'se', 140, 120)).toEqual({ x: 0, y: 0, w: 140, h: 120 })
    expect(resizeBox(rect, 'nw', 20, 10)).toEqual({ x: 20, y: 10, w: 80, h: 70 })
    expect(resizeBox(rect, 'e', 4, 40).w).toBe(8)
  })

  it('scales freehand points into a new bounds box', () => {
    const stroke = {
      shape: 'freehand' as const,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      points: [0, 0, 10, 10],
      stroke: '#fff',
      fill: 'transparent',
      strokeWidth: 2,
    }
    const scaled = scaleFreehand(stroke, { x: 0, y: 0, w: 20, h: 40 })
    expect(scaled.points).toEqual([0, 0, 20, 40])
  })

  it('moves a linear endpoint without flipping the other end', () => {
    const arrow = {
      shape: 'arrow' as const,
      x: 10,
      y: 10,
      w: 40,
      h: 0,
      stroke: '#fff',
      fill: 'transparent',
      strokeWidth: 2,
    }
    expect(moveLinearEndpoint(arrow, 'end', 80, 30)).toEqual({ x: 10, y: 10, w: 70, h: 20 })
    expect(moveLinearEndpoint(arrow, 'start', 0, 20)).toEqual({ x: 0, y: 20, w: 50, h: -10 })
  })

  it('exposes snap circles on boxes and diamonds', () => {
    expect(shapeSnapPoints(rect)).toHaveLength(8)
    expect(shapeSnapPoints({ ...rect, shape: 'diamond' })).toHaveLength(4)
    expect(nearestSnapPoint(rect, { x: 100, y: 40 })).toEqual({ x: 100, y: 40 })
  })

  it('keeps a top-center snap after rebound instead of jumping to the left edge', () => {
    const box = {
      id: 'box',
      kind: 'shape' as const,
      boardId: 'board',
      canvasId: 'canvas',
      shape: 'rect' as const,
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      stroke: '#fff',
      fill: 'transparent',
      strokeWidth: 2,
      createdBy: 'alice',
      createdAt: 1,
      lastModifiedBy: 'alice',
      lastModifiedAt: 1,
      linkedTo: [],
    }
    const arrow = {
      ...box,
      id: 'arrow',
      shape: 'arrow' as const,
      x: 50,
      y: 0,
      w: -70,
      h: 0,
      fromId: 'box',
      fromAnchor: { nx: 0.5, ny: 0 },
    }
    expect(reboundLinear(arrow, { box })).toEqual({ x: 50, y: 0, w: -70, h: 0 })
    const moved = { ...box, x: 20, y: 10, w: 140, h: 100 }
    expect(reboundLinear(arrow, { box: moved })).toEqual({ x: 90, y: 10, w: -110, h: -10 })
  })
})
