import type { BoardDot } from '../../../shared/kiwiboard/types'

export type DotTypeId =
  | 'canvas'
  | 'doc'
  | 'chat'
  | 'file'
  | 'span'
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'line'
  | 'arrow'
  | 'freehand'
  | 'text'
  | 'image'
  | 'audio'
  | 'video'
  | 'pdf'

export const labelForDot = (item: BoardDot): string => {
  switch (item.kind) {
    case 'canvas':
    case 'doc':
    case 'chat':
      return item.title
    case 'file':
      return item.title || item.name
    case 'message':
      return item.text || item.name || item.messageType
    case 'shape':
      return item.text || item.shape
    case 'block':
    case 'span':
      return item.text || item.kind
  }
}

export const pickerTitle = (item: BoardDot): string => {
  const title = item.title?.trim()
  if (title) return title
  return labelForDot(item)
}

export const pickerDescription = (item: BoardDot): string => item.description?.trim() ?? ''

export const pickerTypeId = (item: BoardDot): DotTypeId => {
  switch (item.kind) {
    case 'canvas':
      return 'canvas'
    case 'doc':
      return 'doc'
    case 'chat':
      return 'chat'
    case 'span':
      return 'span'
    case 'shape':
      return item.shape
    case 'block':
      if (item.blockType === 'heading') return 'heading'
      if (item.blockType === 'listItem') return 'list'
      return 'paragraph'
    case 'message':
      if (item.messageType === 'voice') return 'audio'
      if (item.messageType === 'image') return 'image'
      if (item.messageType === 'video') return 'video'
      return 'text'
    case 'file': {
      const mime = item.mimeType
      if (mime.startsWith('image/')) return 'image'
      if (mime.startsWith('audio/')) return 'audio'
      if (mime.startsWith('video/')) return 'video'
      if (mime === 'application/pdf') return 'pdf'
      return 'file'
    }
  }
}

export const pickerSearchText = (item: BoardDot, typeLabel: string): string =>
  [
    pickerTitle(item),
    pickerDescription(item),
    typeLabel,
    pickerTypeId(item),
    labelForDot(item),
    item.kind,
  ]
    .join(' ')
    .toLowerCase()
