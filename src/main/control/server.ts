import { randomBytes } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import type { KiwiControlRequest, KiwiControlResponse } from '../../shared/kiwiControl'
import { listBoards, loadBoard } from '../boards/store'
import { LuaRuntime } from '../lua/runtime'
import { readSettings } from '../stateKeeper'

type PendingRenderer = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

export class KiwiControlServer {
  readonly lua = new LuaRuntime((message) => {
    if (message) console.log('[lua]', message)
  })
  private server: Server | null = null
  private token = ''
  private nextRendererId = 1
  private pendingRenderer = new Map<number, PendingRenderer>()
  private getWindow: () => BrowserWindow | null = () => null

  attach(opts: { getWindow: () => BrowserWindow | null }): void {
    this.getWindow = opts.getWindow
    this.lua.setHandler((op, args) => this.dispatch(op, args, true))
  }

  async start(): Promise<void> {
    const dir = app.getPath('userData')
    await mkdir(dir, { recursive: true })
    this.token = await this.loadOrCreateToken(join(dir, 'cli.token'))
    const socketPath = this.socketPath()
    if (process.platform !== 'win32') {
      const { unlink } = await import('node:fs/promises')
      await unlink(socketPath).catch(() => undefined)
    }
    this.server = createServer((socket) => this.onSocket(socket))
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(socketPath, () => resolve())
    })
    if (process.platform !== 'win32') await chmod(socketPath, 0o600)
  }

  stop(): void {
    this.lua.stop()
    this.server?.close()
    this.server = null
  }

  socketPath(): string {
    if (process.platform === 'win32') return '\\\\.\\pipe\\p2p-kiwi'
    return join(app.getPath('userData'), 'kiwi.sock')
  }

  resolveRenderer(id: number, response: KiwiControlResponse): void {
    const pending = this.pendingRenderer.get(id)
    if (!pending) return
    this.pendingRenderer.delete(id)
    if (response.ok) pending.resolve(response.value)
    else pending.reject(new Error(response.error || 'renderer command failed'))
  }

  async dispatch(op: string, args: Record<string, unknown>, fromLua: boolean): Promise<unknown> {
    if (op === 'boards.list') return listBoards()
    if (op === 'boards.load') {
      const boardId = String(args.boardId ?? '')
      return loadBoard(boardId)
    }
    if (op === 'lua.run') {
      const settings = await readSettings()
      if (!settings.scriptsEnabled) throw new Error('scripts are disabled')
      return this.lua.run(
        String(args.script ?? ''),
        (args.context ?? {}) as Record<string, unknown>,
        {
          shell: Boolean(settings.scriptShellEnabled),
        },
      )
    }
    if (op === 'shell') {
      if (!fromLua) throw new Error('shell is only available to Lua scripts')
      const settings = await readSettings()
      if (!settings.scriptShellEnabled) throw new Error('script shell is disabled')
      const { execFile } = await import('node:child_process')
      const { promisify } = await import('node:util')
      const command = String(args.command ?? '')
      const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
      const shellArgs = process.platform === 'win32' ? ['/c', command] : ['-lc', command]
      const { stdout, stderr } = await promisify(execFile)(shell, shellArgs, {
        timeout: 5000,
        maxBuffer: 1024 * 1024,
      })
      return { stdout, stderr }
    }
    return this.askRenderer(op, args)
  }

  async runHooks(event: string, context: Record<string, unknown>): Promise<unknown[]> {
    const settings = await readSettings()
    if (!settings.scriptsEnabled) return []
    const { readdir, readFile: readHook } = await import('node:fs/promises')
    const dir = join(app.getPath('userData'), 'hooks')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const files = (await readdir(dir)).filter((name) => name.endsWith('.lua')).sort()
    const results: unknown[] = []
    for (const file of files) {
      const script = await readHook(join(dir, file), 'utf8')
      results.push(
        await this.lua.run(
          script,
          { event, ...context },
          { shell: Boolean(settings.scriptShellEnabled) },
        ),
      )
    }
    return results
  }

  private async askRenderer(op: string, args: Record<string, unknown>): Promise<unknown> {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) throw new Error('app window is not ready')
    const id = this.nextRendererId++
    const result = new Promise((resolve, reject) => {
      this.pendingRenderer.set(id, { resolve, reject })
      setTimeout(() => {
        if (!this.pendingRenderer.has(id)) return
        this.pendingRenderer.delete(id)
        reject(new Error('renderer command timed out'))
      }, 8000)
    })
    win.webContents.send('kiwi:command', { id, op, args })
    return result
  }

  private onSocket(socket: Socket): void {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      void this.handleLine(socket, line)
    })
  }

  private async handleLine(socket: Socket, line: string): Promise<void> {
    let response: KiwiControlResponse
    try {
      const request = JSON.parse(line) as KiwiControlRequest
      if (request.token !== this.token) throw new Error('invalid token')
      const value = await this.dispatch(request.op, request.args ?? {}, false)
      response = { ok: true, value }
    } catch (error) {
      response = { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    socket.end(JSON.stringify(response) + '\n')
  }

  private async loadOrCreateToken(path: string): Promise<string> {
    try {
      return (await readFile(path, 'utf8')).trim()
    } catch {
      const token = randomBytes(24).toString('hex')
      await writeFile(path, token, { mode: 0o600 })
      return token
    }
  }
}

export const kiwiControl = new KiwiControlServer()
