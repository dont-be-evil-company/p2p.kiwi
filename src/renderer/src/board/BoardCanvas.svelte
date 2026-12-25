<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { on } from 'svelte/events'
  import ColorPicker from 'svelte-awesome-color-picker'
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import type { ShapeDot, ShapeKind } from '../../../shared/kiwiboard/types'
  import { isLinked } from '../../../shared/kiwiboard/links'
  import {
    drawShape,
    findSnapTarget,
    fitLabel,
    handleCursor,
    hitHandle,
    hitShape,
    isBoxShape,
    isLabeled,
    isLinear,
    labelPad,
    moveLinearEndpoint,
    nearbySnapShapes,
    nearestSnapPoint,
    pointToAnchor,
    reboundLinear,
    resizeBox,
    scaleFreehand,
    shapeBounds,
    shapeHandles,
    textBoxFromDrag,
    shapeSnapPoints,
    translateShape,
    type DrawableShape,
    type ShapeHandle,
  } from './canvasDraw'
  import { publishPointer, readRemotePointers, type RemotePointer } from './presence'

  const tools: Array<{ id: ShapeKind | 'select' | 'pan'; icon: string; label: () => string }> = [
    { id: 'select', icon: 'fa-arrow-pointer', label: () => L.board_tool_select() },
    { id: 'pan', icon: 'fa-hand', label: () => L.board_tool_pan() },
    { id: 'rect', icon: 'fa-square', label: () => L.board_tool_rect() },
    { id: 'ellipse', icon: 'fa-circle', label: () => L.board_tool_ellipse() },
    { id: 'diamond', icon: 'fa-diamond', label: () => L.board_tool_diamond() },
    { id: 'line', icon: 'fa-minus', label: () => L.board_tool_line() },
    { id: 'arrow', icon: 'fa-arrow-right', label: () => L.board_tool_arrow() },
    { id: 'freehand', icon: 'fa-pencil', label: () => L.board_tool_freehand() },
    { id: 'text', icon: 'fa-font', label: () => L.board_tool_text() },
  ]

  const themeColor = (name: string, fallback: string): string => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || fallback
  }

  const isTypingTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  }

  let { canvasId }: { canvasId: string } = $props()

  let tool = $state<ShapeKind | 'select' | 'pan'>('select')
  let panX = $state(0)
  let panY = $state(0)
  let zoom = $state(1)
  let drawing = $state(false)
  let moving = $state(false)
  let moved = $state(false)
  let start = $state({ x: 0, y: 0 })
  let current = $state({ x: 0, y: 0 })
  let moveDx = $state(0)
  let moveDy = $state(0)
  let selectedShape = $state<string | null>(null)
  let flashShapeId = $state<string | null>(null)
  let flashPulse = $state(0)
  let canvasEl: HTMLCanvasElement | undefined = $state()
  let stroke = $state('#f4f4f5')
  let fill = $state('transparent')
  let fillHex = $state('#3b82f6')
  let pickerReady = $state(false)
  let draftPoints = $state<number[]>([])
  let snapHint = $state<string | null>(null)
  let snapPoint = $state<{ x: number; y: number } | null>(null)
  let editingId = $state<string | null>(null)
  let editText = $state('')
  let editorEl: HTMLTextAreaElement | undefined = $state()
  let resizing = $state<ShapeHandle | null>(null)
  let resizeOrigin = $state<ShapeDot | null>(null)
  let hoverHandle = $state<ShapeHandle | null>(null)
  let canvasCursor = $state('default')
  let remotePointers = $state<RemotePointer[]>([])
  let lastPointerPublish = 0
  let canvasAlive = false
  let clipboardShape = $state<{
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
    blobHash?: string
    fromId?: string
    toId?: string
    fromAnchor?: ShapeDot['fromAnchor']
    toAnchor?: ShapeDot['toAnchor']
  } | null>(null)

  const CLIP_PREFIX = 'kiwi-shape:'

  const shapePayload = (shape: ShapeDot) => ({
    shape: shape.shape,
    x: shape.x,
    y: shape.y,
    w: shape.w,
    h: shape.h,
    points: shape.points,
    text: shape.text,
    stroke: shape.stroke,
    fill: shape.fill,
    strokeWidth: shape.strokeWidth,
    blobHash: shape.blobHash,
    fromId: shape.fromId,
    toId: shape.toId,
    fromAnchor: shape.fromAnchor,
    toAnchor: shape.toAnchor,
  })

  const parseClipboard = (text: string) => {
    if (!text.startsWith(CLIP_PREFIX)) return null
    try {
      const parsed = JSON.parse(text.slice(CLIP_PREFIX.length)) as typeof clipboardShape
      if (!parsed || typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return null
      return parsed
    } catch {
      return null
    }
  }

  const shapes = $derived(
    boardState.board
      ? (Object.values(boardState.board.dots).filter(
          (dot): dot is ShapeDot => dot.kind === 'shape' && dot.canvasId === canvasId,
        ) as ShapeDot[])
      : [],
  )

  const selected = $derived(shapes.find((shape) => shape.id === selectedShape) ?? null)
  const editing = $derived(shapes.find((shape) => shape.id === editingId) ?? null)
  const showingSnapCues = $derived(
    (drawing && isLinear(tool)) || (Boolean(resizing) && Boolean(selected && isLinear(selected.shape))),
  )

  $effect(() => {
    if (!selected) return
    stroke = selected.stroke
    fill = selected.fill
    if (selected.fill !== 'transparent') fillHex = selected.fill
  })

  const toWorld = (evt: PointerEvent): { x: number; y: number } => {
    const rect = canvasEl!.getBoundingClientRect()
    return {
      x: (evt.clientX - rect.left - panX) / zoom,
      y: (evt.clientY - rect.top - panY) / zoom,
    }
  }

  const handleSlop = (): number => 8 / zoom

  const drawnShape = (shape: ShapeDot, byId: Record<string, ShapeDot | undefined>): ShapeDot => {
    if (resizing && shape.id === selectedShape) return shape
    if (isLinear(shape.shape) && (shape.fromId || shape.toId)) {
      return { ...shape, ...reboundLinear(shape, byId) }
    }
    return shape
  }

  const visibleShapes = (): ShapeDot[] => {
    const live = shapes.map(liveShape)
    const byId = Object.fromEntries(live.map((shape) => [shape.id, shape]))
    return live.map((shape) => drawnShape(shape, byId))
  }

  const hit = (x: number, y: number): ShapeDot | null => {
    const visible = visibleShapes()
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      if (hitShape(visible[i], x, y)) return shapes[i]
    }
    return null
  }

  const interactiveSelected = (): ShapeDot | null => {
    if (!selected) return null
    return visibleShapes().find((shape) => shape.id === selected.id) ?? selected
  }

  const measureText = (text: string, fontSize: number): number => {
    const ctx = canvasEl?.getContext('2d')
    if (!ctx) return text.length * fontSize * 0.6
    ctx.font = `${fontSize}px sans-serif`
    return ctx.measureText(text).width
  }

  const previewShape = (kind: ShapeKind): DrawableShape => {
    const linear = isLinear(kind)
    const snappedStart = linear ? findSnapTarget(shapes, start.x, start.y) : null
    const snappedEnd = linear ? findSnapTarget(shapes, current.x, current.y) : null
    const x1 = snappedStart?.point.x ?? start.x
    const y1 = snappedStart?.point.y ?? start.y
    const x2 = snappedEnd?.point.x ?? current.x
    const y2 = snappedEnd?.point.y ?? current.y
    if (linear) {
      return {
        shape: kind,
        x: x1,
        y: y1,
        w: x2 - x1,
        h: y2 - y1,
        stroke,
        fill,
        strokeWidth: 2,
      }
    }
    const box = kind === 'text' ? textBoxFromDrag(start, current) : null
    return {
      shape: kind,
      x: box?.x ?? Math.min(start.x, current.x),
      y: box?.y ?? Math.min(start.y, current.y),
      w: box?.w ?? Math.max(8, Math.abs(current.x - start.x)),
      h: box?.h ?? Math.max(8, Math.abs(current.y - start.y)),
      text: kind === 'text' ? '' : undefined,
      points: kind === 'freehand' ? draftPoints : undefined,
      stroke,
      fill,
      strokeWidth: 2,
    }
  }

  const resizedShape = (origin: ShapeDot, handle: ShapeHandle, point: { x: number; y: number }): ShapeDot => {
    if (isLinear(origin.shape) && (handle === 'start' || handle === 'end')) {
      const next = moveLinearEndpoint(origin, handle, point.x, point.y)
      const snap = findSnapTarget(shapes, point.x, point.y, origin.id)
      if (snap) {
        const snapped = moveLinearEndpoint({ ...origin, ...next }, handle, snap.point.x, snap.point.y)
        return {
          ...origin,
          ...snapped,
          fromId: handle === 'start' ? snap.shape.id : origin.fromId,
          toId: handle === 'end' ? snap.shape.id : origin.toId,
          fromAnchor: handle === 'start' ? pointToAnchor(snap.shape, snap.point) : origin.fromAnchor,
          toAnchor: handle === 'end' ? pointToAnchor(snap.shape, snap.point) : origin.toAnchor,
        }
      }
      return {
        ...origin,
        ...next,
        fromId: handle === 'start' ? undefined : origin.fromId,
        toId: handle === 'end' ? undefined : origin.toId,
        fromAnchor: handle === 'start' ? undefined : origin.fromAnchor,
        toAnchor: handle === 'end' ? undefined : origin.toAnchor,
      }
    }
    if (origin.shape === 'freehand' && handle !== 'start' && handle !== 'end') {
      const box = resizeBox(origin, handle, point.x, point.y)
      return { ...origin, ...scaleFreehand(origin, box) }
    }
    if (isBoxShape(origin.shape) && handle !== 'start' && handle !== 'end') {
      return { ...origin, ...resizeBox(origin, handle, point.x, point.y) }
    }
    return origin
  }

  const liveShape = (shape: ShapeDot): ShapeDot => {
    if (resizing && resizeOrigin && shape.id === selectedShape) {
      return resizedShape(resizeOrigin, resizing, current)
    }
    if (!moving || shape.id !== selectedShape) return shape
    const next = translateShape(shape, moveDx, moveDy)
    return { ...shape, ...next }
  }

  const updateSnapCue = (px: number, py: number, ignoreId?: string): void => {
    const snap = findSnapTarget(shapes, px, py, ignoreId)
    snapHint = snap?.shape.id ?? null
    snapPoint = snap?.point ?? null
  }

  const drawSnapCues = (ctx: CanvasRenderingContext2D, live: ShapeDot[]): void => {
    if (!showingSnapCues) return
    const ignoreId = resizing ? (selectedShape ?? undefined) : undefined
    const nearby = nearbySnapShapes(live, current.x, current.y, ignoreId)
    const primary = themeColor('--color-primary', '#6ea8fe')
    for (const shape of nearby) {
      const points = shapeSnapPoints(shape)
      const active =
        snapPoint && snapHint === shape.id ? nearestSnapPoint(shape, snapPoint) : null
      for (const point of points) {
        const highlighted = Boolean(active && active.x === point.x && active.y === point.y)
        ctx.beginPath()
        ctx.fillStyle = highlighted ? primary : 'rgba(110, 168, 254, 0.35)'
        ctx.strokeStyle = primary
        ctx.lineWidth = highlighted ? 2 : 1
        ctx.arc(point.x, point.y, highlighted ? 5 : 3.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }
    if (snapPoint) {
      ctx.beginPath()
      ctx.fillStyle = primary
      ctx.arc(snapPoint.x, snapPoint.y, 5.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  const drawHandles = (ctx: CanvasRenderingContext2D, shape: ShapeDot): void => {
    const primary = themeColor('--color-primary', '#6ea8fe')
    for (const handle of shapeHandles(shape)) {
      ctx.beginPath()
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = primary
      ctx.lineWidth = 1.5
      ctx.rect(handle.x - 4, handle.y - 4, 8, 8)
      ctx.fill()
      ctx.stroke()
    }
  }

  const draw = (): void => {
    if (!canvasEl) return
    const ctx = canvasEl.getContext('2d')
    if (!ctx) return
    const { width, height } = canvasEl
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = themeColor('--color-base-300', '#1d232a')
    ctx.fillRect(0, 0, width, height)
    const grid = 32 * zoom
    const originX = ((panX % grid) + grid) % grid
    const originY = ((panY % grid) + grid) % grid
    ctx.strokeStyle = themeColor('--color-base-content', '#f5f5f6')
    ctx.globalAlpha = 0.08
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = originX; x < width; x += grid) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, height)
    }
    for (let y = originY; y < height; y += grid) {
      ctx.moveTo(0, y)
      ctx.lineTo(width, y)
    }
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.setTransform(zoom, 0, 0, zoom, panX, panY)
    const live = shapes.map(liveShape)
    const byId = Object.fromEntries(live.map((shape) => [shape.id, shape]))
    for (const shape of live) {
      const drawn = drawnShape(shape, byId)
      drawShape(ctx, editingId === shape.id ? { ...drawn, text: undefined } : drawn)
      if (boardState.board && isLinked(boardState.board, shape.id)) {
        const box = shapeBounds(drawn)
        ctx.fillStyle = '#f5c542'
        ctx.beginPath()
        ctx.arc(box.x + box.w - 6, box.y + 6, 5, 0, Math.PI * 2)
        ctx.fill()
      }
      if (selectedShape === shape.id || snapHint === shape.id) {
        const box = shapeBounds(drawn)
        ctx.strokeStyle = themeColor('--color-primary', '#6ea8fe')
        ctx.strokeRect(box.x - 4, box.y - 4, box.w + 8, box.h + 8)
      }
      if (flashShapeId === shape.id) {
        const box = shapeBounds(drawn)
        const pulse = 6 + Math.sin(flashPulse) * 4
        ctx.save()
        ctx.strokeStyle = '#f5c542'
        ctx.lineWidth = 3
        ctx.globalAlpha = 0.55 + Math.sin(flashPulse) * 0.35
        ctx.strokeRect(box.x - pulse, box.y - pulse, box.w + pulse * 2, box.h + pulse * 2)
        ctx.restore()
      }
      if (selectedShape === shape.id && tool === 'select' && !editingId) {
        drawHandles(ctx, drawn)
      }
    }
    drawSnapCues(ctx, live)
    if (drawing && tool !== 'select' && tool !== 'pan') {
      drawShape(ctx, previewShape(tool))
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    for (const pointer of remotePointers) {
      const x = panX + pointer.x * zoom
      const y = panY + pointer.y * zoom
      ctx.fillStyle = pointer.color
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x, y + 16)
      ctx.lineTo(x + 12, y + 12)
      ctx.closePath()
      ctx.fill()
      ctx.font = '12px sans-serif'
      const label = pointer.name
      const width = ctx.measureText(label).width + 10
      ctx.fillStyle = pointer.color
      ctx.fillRect(x + 12, y + 16, width, 16)
      ctx.fillStyle = pointer.foregroundColor
      ctx.fillText(label, x + 17, y + 28)
    }
  }

  $effect(() => {
    void shapes
    void panX
    void panY
    void zoom
    void selectedShape
    void drawing
    void moving
    void moveDx
    void moveDy
    void current
    void draftPoints
    void snapHint
    void snapPoint
    void editingId
    void resizing
    void hoverHandle
    void remotePointers
    void flashShapeId
    void flashPulse
    draw()
  })

  $effect(() => {
    const id = boardState.selectedDotId
    untrack(() => {
      const dot = id && boardState.board ? boardState.board.dots[id] : null
      if (dot?.kind === 'shape' && dot.canvasId === canvasId) selectedShape = dot.id
    })
  })

  let handledFlashNonce = 0

  $effect(() => {
    const nonce = boardState.flashNonce
    const id = boardState.flashDotId
    const el = canvasEl
    if (!id || !nonce || nonce === handledFlashNonce || !el) {
      if (!id) flashShapeId = null
      return () => {}
    }
    return untrack(() => {
      const dot = boardState.board?.dots[id]
      if (dot?.kind !== 'shape' || dot.canvasId !== canvasId) {
        flashShapeId = null
        return () => {}
      }
      handledFlashNonce = nonce
      selectedShape = dot.id
      const box = shapeBounds(dot)
      panX = el.width / 2 - (box.x + box.w / 2) * zoom
      panY = el.height / 2 - (box.y + box.h / 2) * zoom
      flashShapeId = dot.id
      const started = performance.now()
      let frame = 0
      let timeout = 0
      const finish = (): void => {
        flashShapeId = null
        if (boardState.flashNonce === nonce) boardState.clearFlash()
      }
      const tick = (now: number): void => {
        flashPulse = (now - started) / 80
        if (now - started < 800) frame = requestAnimationFrame(tick)
        else finish()
      }
      frame = requestAnimationFrame(tick)
      timeout = window.setTimeout(finish, 800)
      return () => {
        cancelAnimationFrame(frame)
        window.clearTimeout(timeout)
      }
    })
  })

  const refreshRemotePointers = (): void => {
    queueMicrotask(() => {
      if (!canvasAlive) return
      const awareness = boardState.engine?.awareness
      remotePointers = awareness ? readRemotePointers(awareness, 'canvas', canvasId) : []
    })
  }

  const publishCanvasPointer = (point: { x: number; y: number } | null): void => {
    const awareness = boardState.engine?.awareness
    if (!awareness) return
    const now = Date.now()
    if (point && now - lastPointerPublish < 40) return
    lastPointerPublish = now
    publishPointer(
      awareness,
      point ? { surface: 'canvas', id: canvasId, x: point.x, y: point.y } : null,
    )
  }

  const leaveCanvas = (): void => {
    queueMicrotask(() => {
      if (!canvasAlive) return
      publishCanvasPointer(null)
    })
  }

  $effect(() => {
    const engine = boardState.engine
    canvasAlive = true
    if (!engine) {
      remotePointers = []
      return () => {
        canvasAlive = false
      }
    }
    const onAwareness = (): void => refreshRemotePointers()
    engine.awareness.on('change', onAwareness)
    refreshRemotePointers()
    return () => {
      canvasAlive = false
      engine.awareness.off('change', onAwareness)
      publishPointer(engine.awareness, null)
    }
  })

  const resize = (): void => {
    if (!canvasEl) return
    const parent = canvasEl.parentElement
    if (!parent) return
    canvasEl.width = parent.clientWidth
    canvasEl.height = parent.clientHeight
    draw()
  }

  $effect(() => {
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  })

  const applyColors = (nextStroke = stroke, nextFill = fill): void => {
    if (!pickerReady) return
    stroke = nextStroke
    fill = nextFill
    if (nextFill !== 'transparent') fillHex = nextFill
    if (!selected || !boardState.engine) return
    if (selected.stroke === nextStroke && selected.fill === nextFill) return
    boardState.engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: selected.id, stroke: nextStroke, fill: nextFill },
    })
  }

  const deleteSelected = (): void => {
    if (!selectedShape || !boardState.engine) return
    boardState.engine.applyCanvasOp({ type: 'delete-shape', canvasId, shapeId: selectedShape })
    selectedShape = null
    editingId = null
    boardState.selectedDotId = canvasId
    canvasEl?.focus()
  }

  const undo = (): void => {
    boardState.engine?.undoCanvas()
    if (selectedShape && !boardState.engine?.board.dots[selectedShape]) {
      selectedShape = null
      boardState.selectedDotId = canvasId
    }
    canvasEl?.focus()
  }

  const redo = (): void => {
    boardState.engine?.redoCanvas()
    if (selectedShape && !boardState.engine?.board.dots[selectedShape]) {
      selectedShape = null
      boardState.selectedDotId = canvasId
    }
    canvasEl?.focus()
  }

  const copySelected = async (): Promise<void> => {
    if (!selected) return
    clipboardShape = shapePayload(selected)
    try {
      await navigator.clipboard.writeText(CLIP_PREFIX + JSON.stringify(clipboardShape))
    } catch {
      // Keep the in-memory clipboard when the system clipboard is unavailable.
    }
    canvasEl?.focus()
  }

  const pasteShape = async (): Promise<void> => {
    if (!boardState.engine) return
    let source = clipboardShape
    try {
      const parsed = parseClipboard(await navigator.clipboard.readText())
      if (parsed) source = parsed
    } catch {
      // Fall back to the in-memory clipboard.
    }
    if (!source) return
    const cloned = boardState.engine.cloneShape(canvasId, source)
    selectedShape = cloned.id
    boardState.selectedDotId = cloned.id
    tool = 'select'
    canvasEl?.focus()
  }

  const cutSelected = async (): Promise<void> => {
    if (!selected) return
    await copySelected()
    deleteSelected()
  }

  const beginEdit = (shape: ShapeDot): void => {
    if (!isLabeled(shape.shape)) return
    editingId = shape.id
    editText = shape.text ?? ''
    selectedShape = shape.id
    boardState.selectedDotId = shape.id
  }

  const commitEdit = (nextValue = editText): void => {
    if (!editingId || !boardState.engine) return
    const shape = shapes.find((item) => item.id === editingId)
    const text = nextValue.trim()
    editingId = null
    if (!shape) return
    if (shape.shape === 'text' && !text) {
      boardState.engine.applyCanvasOp({ type: 'delete-shape', canvasId, shapeId: shape.id })
      selectedShape = null
      boardState.selectedDotId = canvasId
      canvasEl?.focus()
      return
    }
    boardState.engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: { id: shape.id, text },
    })
    selectedShape = shape.id
    boardState.selectedDotId = shape.id
    canvasEl?.focus()
  }

  const commitResize = (): void => {
    if (!resizing || !resizeOrigin || !boardState.engine) return
    const next = resizedShape(resizeOrigin, resizing, current)
    boardState.engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: {
        id: resizeOrigin.id,
        x: next.x,
        y: next.y,
        w: next.w,
        h: next.h,
        points: next.points,
        fromId: isLinear(resizeOrigin.shape) ? (next.fromId ?? null) : undefined,
        toId: isLinear(resizeOrigin.shape) ? (next.toId ?? null) : undefined,
        fromAnchor: isLinear(resizeOrigin.shape) ? (next.fromAnchor ?? null) : undefined,
        toAnchor: isLinear(resizeOrigin.shape) ? (next.toAnchor ?? null) : undefined,
      },
    })
  }

  const onPointerDown = (evt: PointerEvent): void => {
    if (editingId) commitEdit()
    canvasEl?.focus()
    try {
      canvasEl?.setPointerCapture(evt.pointerId)
    } catch {
      // Synthetic pointer events cannot always capture.
    }
    const point = toWorld(evt)
    if (tool === 'pan' || evt.button === 1) {
      drawing = true
      start = { x: evt.clientX, y: evt.clientY }
      return
    }
    if (tool === 'select') {
      const currentSelected = interactiveSelected()
      if (currentSelected) {
        const handle = hitHandle(currentSelected, point.x, point.y, handleSlop())
        if (handle) {
          resizing = handle
          resizeOrigin = currentSelected
          current = point
          moved = false
          start = point
          if (isLinear(currentSelected.shape)) updateSnapCue(point.x, point.y, currentSelected.id)
          return
        }
      }
      const found = hit(point.x, point.y)
      selectedShape = found?.id ?? null
      boardState.selectedDotId = found?.id ?? canvasId
      if (found) {
        moving = true
        moved = false
        start = point
        moveDx = 0
        moveDy = 0
      }
      return
    }
    drawing = true
    start = point
    current = point
    draftPoints = tool === 'freehand' ? [point.x, point.y] : []
    snapHint = null
    snapPoint = null
    if (isLinear(tool)) updateSnapCue(point.x, point.y)
  }

  const onPointerMove = (evt: PointerEvent): void => {
    const point = toWorld(evt)
    publishCanvasPointer(point)
    if (resizing && resizeOrigin) {
      current = point
      if (Math.hypot(point.x - start.x, point.y - start.y) > 2) moved = true
      if (isLinear(resizeOrigin.shape)) updateSnapCue(point.x, point.y, resizeOrigin.id)
      canvasCursor = handleCursor(resizing, tool)
      return
    }
    if (moving && selected) {
      moveDx = point.x - start.x
      moveDy = point.y - start.y
      if (Math.hypot(moveDx, moveDy) > 2) moved = true
      canvasCursor = 'move'
      return
    }
    if (!drawing) {
      const currentSelected = interactiveSelected()
      if (tool === 'select' && currentSelected) {
        hoverHandle = hitHandle(currentSelected, point.x, point.y, handleSlop())
      } else {
        hoverHandle = null
      }
      canvasCursor = handleCursor(hoverHandle, tool)
      if (isLinear(tool)) updateSnapCue(point.x, point.y)
      return
    }
    if (tool === 'pan' || evt.buttons === 4) {
      panX += evt.clientX - start.x
      panY += evt.clientY - start.y
      start = { x: evt.clientX, y: evt.clientY }
      canvasCursor = 'grabbing'
      return
    }
    current = point
    if (tool === 'freehand') draftPoints = [...draftPoints, current.x, current.y]
    if (isLinear(tool)) {
      const endSnap = findSnapTarget(shapes, current.x, current.y)
      const startSnap = findSnapTarget(shapes, start.x, start.y)
      const snap = endSnap ?? startSnap
      snapHint = snap?.shape.id ?? null
      snapPoint = snap?.point ?? null
    }
  }

  const onPointerUp = (): void => {
    if (resizing) {
      if (moved) commitResize()
      resizing = null
      resizeOrigin = null
      snapHint = null
      snapPoint = null
      moved = false
      return
    }
    if (moving) {
      moving = false
      if (moved && selected && boardState.engine) {
        const next = translateShape(selected, moveDx, moveDy)
        boardState.engine.applyCanvasOp({
          type: 'upsert-shape',
          canvasId,
          shape: { id: selected.id, ...next },
        })
      }
      moveDx = 0
      moveDy = 0
      moved = false
      canvasCursor = handleCursor(hoverHandle, tool)
      return
    }
    if (!drawing) return
    drawing = false
    snapHint = null
    snapPoint = null
    if (tool === 'select' || tool === 'pan' || !boardState.engine) return
    const kind = tool
    const draft = previewShape(kind)
    const snappedStart = isLinear(kind) ? findSnapTarget(shapes, start.x, start.y) : null
    const snappedEnd = isLinear(kind) ? findSnapTarget(shapes, current.x, current.y) : null
    const shape = boardState.engine.applyCanvasOp({
      type: 'upsert-shape',
      canvasId,
      shape: {
        shape: kind,
        x: draft.x,
        y: draft.y,
        w: isLinear(kind) ? draft.w : Math.max(8, Math.abs(draft.w)),
        h: isLinear(kind) ? draft.h : Math.max(8, Math.abs(draft.h)),
        text: kind === 'text' ? '' : undefined,
        points: kind === 'freehand' ? draftPoints : undefined,
        stroke,
        fill,
        fromId: snappedStart?.shape.id,
        toId: snappedEnd?.shape.id,
        fromAnchor: snappedStart ? pointToAnchor(snappedStart.shape, snappedStart.point) : undefined,
        toAnchor: snappedEnd ? pointToAnchor(snappedEnd.shape, snappedEnd.point) : undefined,
      },
    })
    draftPoints = []
    if (shape) {
      selectedShape = shape.id
      boardState.selectedDotId = shape.id
      tool = 'select'
      canvasCursor = 'default'
      if (shape.shape === 'text') beginEdit(shape)
    }
  }

  const onDoubleClick = (evt: MouseEvent): void => {
    const rect = canvasEl!.getBoundingClientRect()
    const point = {
      x: (evt.clientX - rect.left - panX) / zoom,
      y: (evt.clientY - rect.top - panY) / zoom,
    }
    const found = hit(point.x, point.y)
    if (found) beginEdit(found)
  }

  const onWheel = (evt: WheelEvent): void => {
    evt.preventDefault()
    zoom = Math.min(4, Math.max(0.2, zoom * (evt.deltaY > 0 ? 0.9 : 1.1)))
  }

  const editorMetrics = $derived.by(() => {
    if (!editing) return null
    const box = shapeBounds(editing)
    const pad = labelPad(editing.shape)
    const fitted = fitLabel(editText || ' ', Math.max(8, box.w - pad * 2), Math.max(8, box.h - pad * 2), measureText)
    const lineH = fitted.fontSize * 1.2
    const blockH = Math.max(lineH, fitted.lines.length * lineH)
    const extra = Math.max(0, (box.h - pad * 2 - blockH) / 2)
    return { box, pad, fitted, lineH, extra }
  })

  const editorStyle = $derived.by(() => {
    if (!editing || !editorMetrics) return ''
    const { box, pad, fitted, lineH, extra } = editorMetrics
    return [
      `left:${panX + box.x * zoom}px`,
      `top:${panY + box.y * zoom}px`,
      `width:${box.w * zoom}px`,
      `height:${box.h * zoom}px`,
      `font-family:sans-serif`,
      `font-size:${fitted.fontSize * zoom}px`,
      `line-height:${lineH * zoom}px`,
      `padding:${(pad + extra) * zoom}px ${pad * zoom}px ${pad * zoom}px`,
      `color:${editing.stroke}`,
    ].join(';')
  })

  $effect(() => {
    if (!editingId || !editorEl) return
    editorEl.focus()
    editorEl.select()
  })

  onMount(() => {
    const ready = requestAnimationFrame(() => {
      pickerReady = true
    })
    const onKey = (evt: KeyboardEvent): void => {
      if (isTypingTarget(evt.target)) return
      const key = evt.key.toLowerCase()
      if ((evt.ctrlKey || evt.metaKey) && key === 'z') {
        evt.preventDefault()
        if (evt.shiftKey) redo()
        else undo()
        return
      }
      if ((evt.ctrlKey || evt.metaKey) && key === 'y') {
        evt.preventDefault()
        redo()
        return
      }
      if ((evt.ctrlKey || evt.metaKey) && key === 'c') {
        if (!selectedShape) return
        evt.preventDefault()
        void copySelected()
        return
      }
      if ((evt.ctrlKey || evt.metaKey) && key === 'x') {
        if (!selectedShape) return
        evt.preventDefault()
        void cutSelected()
        return
      }
      if ((evt.ctrlKey || evt.metaKey) && key === 'v') {
        evt.preventDefault()
        void pasteShape()
        return
      }
      if ((evt.ctrlKey || evt.metaKey) && key === 'd') {
        if (!selectedShape) return
        evt.preventDefault()
        void copySelected().then(() => pasteShape())
        return
      }
      if (evt.key === 'Enter' && selected && isLabeled(selected.shape)) {
        evt.preventDefault()
        beginEdit(selected)
        return
      }
      if (evt.key === 'Delete' || evt.key === 'Backspace') {
        if (!selectedShape) return
        evt.preventDefault()
        deleteSelected()
      }
    }
    const offKey = on(window, 'keydown', onKey as EventListener)
    return () => {
      cancelAnimationFrame(ready)
      offKey()
    }
  })
</script>

<div class="board-canvas" data-dot-id={canvasId}>
  <div class="flex flex-wrap items-center gap-2 border-b border-base-300 bg-base-100 p-2">
    <div class="join">
      {#each tools as item (item.id)}
        <button
          type="button"
          class="btn btn-sm join-item {tool === item.id ? 'btn-primary' : 'btn-ghost'}"
          title={item.label()}
          aria-label={item.label()}
          aria-pressed={tool === item.id}
          onclick={() => {
            tool = item.id
            canvasCursor = handleCursor(null, item.id)
          }}
        >
          <i class="fa-solid {item.icon}"></i>
        </button>
      {/each}
    </div>
    <div class="join">
      <button type="button" class="btn btn-ghost btn-sm join-item" title={L.board_undo()} aria-label={L.board_undo()} onclick={undo}>
        <i class="fa-solid fa-rotate-left"></i>
      </button>
      <button type="button" class="btn btn-ghost btn-sm join-item" title={L.board_redo()} aria-label={L.board_redo()} onclick={redo}>
        <i class="fa-solid fa-rotate-right"></i>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm join-item"
        title={L.board_copy_shape()}
        aria-label={L.board_copy_shape()}
        disabled={!selectedShape}
        onclick={() => void copySelected()}
      >
        <i class="fa-solid fa-copy"></i>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm join-item"
        title={L.board_cut_shape()}
        aria-label={L.board_cut_shape()}
        disabled={!selectedShape}
        onclick={() => void cutSelected()}
      >
        <i class="fa-solid fa-scissors"></i>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm join-item"
        title={L.board_paste_shape()}
        aria-label={L.board_paste_shape()}
        onclick={() => void pasteShape()}
      >
        <i class="fa-solid fa-paste"></i>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm join-item"
        title={L.board_delete_shape()}
        aria-label={L.board_delete_shape()}
        disabled={!selectedShape}
        onclick={deleteSelected}
      >
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>
    <div class="board-color-pickers flex items-center gap-2">
      <span class="text-xs opacity-70">{L.board_stroke()}</span>
      <ColorPicker
        bind:hex={stroke}
        label=""
        isTextInput={false}
        isAlpha={false}
        onInput={(color) => {
          if (color.hex) applyColors(color.hex, fill)
        }}
      />
      <span class="text-xs opacity-70">{L.board_fill()}</span>
      <ColorPicker
        bind:hex={fillHex}
        label=""
        isTextInput={false}
        isAlpha={false}
        onInput={(color) => {
          if (color.hex) applyColors(stroke, color.hex)
        }}
      />
      <button
        type="button"
        class="btn btn-xs {fill === 'transparent' ? 'btn-primary' : 'btn-ghost'}"
        onclick={() => applyColors(stroke, 'transparent')}
      >
        {L.board_fill_transparent()}
      </button>
    </div>
  </div>
  <div class="board-canvas-stage">
    <canvas
      bind:this={canvasEl}
      tabindex="0"
      style={`cursor:${canvasCursor}`}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={leaveCanvas}
      ondblclick={onDoubleClick}
      onwheel={onWheel}
    ></canvas>
    {#if editing}
      <textarea
        bind:this={editorEl}
        class="board-canvas-editor"
        style={editorStyle}
        bind:value={editText}
        aria-label={L.board_edit_shape_text()}
        onblur={(evt) => commitEdit(evt.currentTarget.value)}
        onkeydown={(evt) => {
          if (evt.key === 'Enter' && !evt.shiftKey) {
            evt.preventDefault()
            evt.currentTarget.blur()
          }
          if (evt.key === 'Escape') {
            const shape = editing
            editingId = null
            if (shape?.shape === 'text' && !(shape.text ?? '').trim() && boardState.engine) {
              boardState.engine.applyCanvasOp({
                type: 'delete-shape',
                canvasId,
                shapeId: shape.id,
              })
              selectedShape = null
              boardState.selectedDotId = canvasId
            }
            canvasEl?.focus()
          }
        }}
      ></textarea>
    {/if}
  </div>
</div>
