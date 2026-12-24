import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:net'

const userData = (): string => {
  if (process.env.KIWI_USER_DATA) return process.env.KIWI_USER_DATA
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support/p2p.kiwi')
  if (process.platform === 'win32') return join(process.env.APPDATA ?? '', 'p2p.kiwi')
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'p2p.kiwi')
}

const socketPath = (): string => {
  if (process.platform === 'win32') return '\\\\.\\pipe\\p2p-kiwi'
  return join(userData(), 'kiwi.sock')
}

const request = async (op: string, args: Record<string, unknown> = {}): Promise<unknown> => {
  const token = (await readFile(join(userData(), 'cli.token'), 'utf8')).trim()
  const payload = JSON.stringify({ token, op, args }) + '\n'
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath())
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(payload))
    socket.on('data', (chunk) => {
      buffer += chunk
    })
    socket.on('end', () => {
      try {
        const response = JSON.parse(buffer) as { ok: boolean; value?: unknown; error?: string }
        if (!response.ok) reject(new Error(response.error || 'command failed'))
        else resolve(response.value)
      } catch (error) {
        reject(error)
      }
    })
    socket.on('error', reject)
  })
}

const usage = (): never => {
  console.log(`Usage:
  kiwi boards
  kiwi board <boardId>
  kiwi open <boardId>
  kiwi current
  kiwi cmd <command> [json-args]
  kiwi lua <script>`)
  process.exit(1)
}

const main = async (): Promise<void> => {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd) usage()
  if (cmd === 'boards') {
    console.log(JSON.stringify(await request('boards.list'), null, 2))
    return
  }
  if (cmd === 'board') {
    if (!rest[0]) usage()
    console.log(JSON.stringify(await request('boards.load', { boardId: rest[0] }), null, 2))
    return
  }
  if (cmd === 'open') {
    if (!rest[0]) usage()
    console.log(JSON.stringify(await request('boards.open', { boardId: rest[0] }), null, 2))
    return
  }
  if (cmd === 'current') {
    console.log(JSON.stringify(await request('boards.current'), null, 2))
    return
  }
  if (cmd === 'cmd') {
    if (!rest[0]) usage()
    const args = rest[1] ? (JSON.parse(rest[1]) as Record<string, unknown>) : {}
    console.log(JSON.stringify(await request('boards.command', { name: rest[0], args }), null, 2))
    return
  }
  if (cmd === 'lua') {
    if (!rest[0]) usage()
    console.log(JSON.stringify(await request('lua.run', { script: rest.join(' ') }), null, 2))
    return
  }
  usage()
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
