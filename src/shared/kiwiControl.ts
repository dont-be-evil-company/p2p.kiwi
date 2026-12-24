export type KiwiControlRequest = {
  token?: string
  op: string
  args?: Record<string, unknown>
}

export type KiwiControlResponse = {
  ok: boolean
  value?: unknown
  error?: string
}

export type LuaPermissions = {
  shell: boolean
}

export type LuaRunRequest = {
  script: string
  context?: Record<string, unknown>
  permissions?: LuaPermissions
}

export type HookEventName = 'incoming_call' | 'chat_message' | 'board_change'

export const KIWI_BOARD_COMMANDS = [
  'getBoard',
  'rename',
  'createCanvas',
  'createDoc',
  'createChat',
  'applyCanvasOp',
  'applyDocOp',
  'sendMessage',
  'linkDots',
  'unlinkDots',
  'deleteDot',
  'updateDot',
  'checkpoint',
] as const

export type KiwiBoardCommand = (typeof KIWI_BOARD_COMMANDS)[number]
