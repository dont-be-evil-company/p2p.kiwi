import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { LuaPermissions } from '../../shared/kiwiControl'

type HostCall = {
  type: 'call'
  id: number
  op: string
  args?: Record<string, unknown>
}

type HostResult = {
  type: 'result'
  id: number
  ok: boolean
  value?: unknown
  error?: string
}

export type LuaHostHandler = (op: string, args: Record<string, unknown>) => Promise<unknown>

const runtimeDir = (): string => {
  const packed = join(process.resourcesPath ?? '', 'lua-runtime')
  if (existsSync(join(packed, 'bootstrap.lua'))) return packed
  return join(app.getAppPath(), 'native/lua-runtime')
}

export const resolveLuaBinary = (): string | null => {
  if (process.env.LUAJIT_BIN && existsSync(process.env.LUAJIT_BIN)) return process.env.LUAJIT_BIN
  const names = process.platform === 'win32' ? ['luajit.exe', 'lua.exe'] : ['luajit', 'lua']
  const pathDirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')
  for (const name of names) {
    for (const dir of pathDirs) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

export class LuaRuntime {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private handler: LuaHostHandler | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly onLog?: (message: string) => void) {}

  setHandler(handler: LuaHostHandler): void {
    this.handler = handler
  }

  available(): boolean {
    return Boolean(resolveLuaBinary())
  }

  run(
    script: string,
    context: Record<string, unknown> = {},
    permissions: LuaPermissions = { shell: false },
  ): Promise<unknown> {
    const run = this.queue.then(() => this.runNow(script, context, permissions))
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  stop(): void {
    this.child?.kill()
    this.child = null
    for (const pending of this.pending.values()) pending.reject(new Error('Lua runtime stopped'))
    this.pending.clear()
  }

  private async runNow(
    script: string,
    context: Record<string, unknown>,
    permissions: LuaPermissions,
  ): Promise<unknown> {
    await this.ensureChild()
    const id = this.nextId++
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.stop()
        reject(new Error('Lua script timed out'))
      }, 5000)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
    })
    this.child!.stdin.write(
      JSON.stringify({ type: 'run', id, script, context, permissions }) + '\n',
    )
    return result
  }

  private async ensureChild(): Promise<void> {
    if (this.child && !this.child.killed) return
    const binary = resolveLuaBinary()
    if (!binary) throw new Error('LuaJIT was not found')
    const bootstrap = join(runtimeDir(), 'bootstrap.lua')
    this.child = spawn(binary, [bootstrap], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '' },
    })
    this.buffer = ''
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk))
    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', (chunk: string) => this.onLog?.(chunk.trim()))
    this.child.on('exit', () => {
      this.child = null
    })
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    let newline = this.buffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.onLine(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  private onLine(line: string): void {
    let message: HostCall | HostResult
    try {
      message = JSON.parse(line) as HostCall | HostResult
    } catch {
      this.onLog?.('invalid Lua runtime message')
      return
    }
    if (message.type === 'result') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.ok) pending.resolve(message.value)
      else pending.reject(new Error(message.error || 'Lua script failed'))
      return
    }
    if (message.type === 'call') {
      void this.handleCall(message)
    }
  }

  private async handleCall(message: HostCall): Promise<void> {
    try {
      if (message.op === 'log') {
        this.onLog?.(String(message.args?.message ?? ''))
        this.reply(message.id, true, true)
        return
      }
      if (!this.handler) throw new Error('Lua host is not ready')
      const value = await this.handler(message.op, message.args ?? {})
      this.reply(message.id, true, value)
    } catch (error) {
      this.reply(
        message.id,
        false,
        undefined,
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  private reply(id: number, ok: boolean, value?: unknown, error?: string): void {
    this.child?.stdin.write(JSON.stringify({ type: 'return', id, ok, value, error }) + '\n')
  }
}
