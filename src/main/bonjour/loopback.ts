import { createServer, type ServerResponse } from 'node:http'
import { LOGIN_TTL_MS } from './loginTransaction'

export type LoopbackCallback = { code: string; state: string }

const successPage =
  '<!doctype html><p>Signed in to Bonjour. You can close this tab and return to p2p.kiwi.</p>'

const finish = (res: ServerResponse, status: number, body = ''): void => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(body)
}

export const startAuthLoopback = (
  onCallback: (callback: LoopbackCallback) => Promise<boolean>,
): Promise<{ url: string; close: () => void }> =>
  new Promise((resolve, reject) => {
    let closed = false
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method !== 'GET' || url.pathname !== '/bonjour-auth') {
        finish(res, req.method === 'GET' ? 404 : 405)
        return
      }
      const codes = url.searchParams.getAll('code')
      const states = url.searchParams.getAll('state')
      if (codes.length !== 1 || states.length !== 1 || !codes[0] || !states[0]) {
        finish(res, 400)
        return
      }
      void onCallback({ code: codes[0], state: states[0] }).then(
        (accepted) => {
          if (!accepted) {
            finish(res, 400)
            return
          }
          finish(res, 200, successPage)
          close()
        },
        () => finish(res, 400),
      )
    })
    const close = (): void => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      server.close()
    }
    const timer = setTimeout(close, LOGIN_TTL_MS)
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('auth loopback failed to bind'))
        return
      }
      resolve({ url: `http://127.0.0.1:${addr.port}/bonjour-auth`, close })
    })
  })
