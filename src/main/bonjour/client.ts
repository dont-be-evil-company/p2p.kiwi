import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, safeStorage, shell } from 'electron'
import { loadOrCreateIdentity } from '../identityStore'
import { DeviceTrust } from './deviceTrust'
import { decodeDeviceKey, decryptEnvelope, encryptEnvelope } from './envelope'
import { HeldSignals, openIncomingSignal } from './signalTrust'
import { TrpcHttp } from './trpc'
import type {
  BonjourContact,
  BonjourEvent,
  BonjourList,
  BonjourMe,
  BonjourServerError,
  BonjourRequest,
  CallKind,
  PlainSignal,
  PresenceStatus,
  SignalType,
} from './types'
import { startAuthLoopback } from './loopback'
import { LoginTransactions } from './loginTransaction'
import { eventsWsUrl, parseBonjourAuthCallback } from './urls'
import { BonjourServerErrorEnum } from './enums'

const EVENTS_RECONNECT_MS = 2_000

const tokenPath = (): string => join(app.getPath('userData'), 'bonjour-session.bin')
const deskPath = (): string => join(app.getPath('userData'), 'bonjour-invite-desk.bin')

type InviteCode = { id: string; token: string; expiresAt: string }
type InviteRedeemResult = {
  callId: string
  expiresAt: string
  peer: { userId: string; username: string | null; devicePublicKey: string }
}

const persistToken = async (token: string | null): Promise<void> => {
  await writePacked(tokenPath(), token)
}

const persistDesk = async (secret: string | null): Promise<void> => {
  await writePacked(deskPath(), secret)
}

const readPacked = async (file: string): Promise<string | null> => {
  if (!existsSync(file)) return null
  const packed = readFileSync(file)
  if (!packed.length) return null
  try {
    return (await safeStorage.isAsyncEncryptionAvailable())
      ? (await safeStorage.decryptStringAsync(packed)).result
      : packed.toString('utf8')
  } catch {
    return null
  }
}

const writePacked = async (file: string, value: string | null): Promise<void> => {
  mkdirSync(app.getPath('userData'), { recursive: true })
  if (!value) {
    writeFileSync(file, Buffer.alloc(0), { mode: 0o600 })
    return
  }
  const stored = (await safeStorage.isAsyncEncryptionAvailable())
    ? await safeStorage.encryptStringAsync(value)
    : Buffer.from(value, 'utf8')
  writeFileSync(file, stored, { mode: 0o600 })
}

const readToken = async (): Promise<string | null> => readPacked(tokenPath())
const readDesk = async (): Promise<string | null> => readPacked(deskPath())

export class BonjourClient {
  private token: string | null = null
  private deskSecret: string | null = null
  private inviteCallIds = new Set<string>()
  private deskChain: Promise<void> = Promise.resolve()
  private http: TrpcHttp | null = null
  private ws: WebSocket | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private eventsReconnect: ReturnType<typeof setTimeout> | null = null
  private eventsGeneration = 0
  private window: BrowserWindow | null = null
  private serverUrl = ''
  private loginTx = new LoginTransactions()
  private loopback: { close: () => void } | null = null
  private deviceTrust = new DeviceTrust()
  private seenSignals = new Set<string>()
  private heldSignals = new HeldSignals<PlainSignal>()
  presence: PresenceStatus = 'offline'

  attachWindow(win: BrowserWindow): void {
    this.window = win
    if ((this.token || this.deskSecret) && this.serverUrl) this.openEvents()
  }

  private liveWindow(): BrowserWindow | null {
    if (this.window && !this.window.isDestroyed()) return this.window
    return BrowserWindow.getAllWindows().find((open) => !open.isDestroyed()) ?? null
  }

  emit(channel: string, payload: unknown): void {
    const win = this.liveWindow()
    if (!win || win.webContents.isDestroyed()) return
    win.webContents.send(channel, payload)
  }

  async configured(serverUrl: string): Promise<void> {
    const next = serverUrl.replace(/\/$/, '')
    const changed = Boolean(this.serverUrl) && this.serverUrl !== next
    this.serverUrl = next
    this.loadPins()
    this.http = new TrpcHttp(this.serverUrl)
    this.token = await readToken()
    if (changed) {
      this.cancelLogin()
      this.deskSecret = null
      this.inviteCallIds.clear()
      await persistDesk(null)
    } else if (!this.deskSecret) {
      this.deskSecret = await readDesk()
    }
    void this.ensureDesk()
    if (!this.token) return
    try {
      await this.publishDeviceKey()
    } catch (error) {
      console.error('bonjour device key', error)
    }
  }

  async handleAuthUrl(url: string): Promise<void> {
    const parsed = parseBonjourAuthCallback(url)
    if (!parsed) return
    await this.finishLogin(parsed)
  }

  async handleAuthToken(token: string): Promise<void> {
    this.token = token
    persistToken(token)
    try {
      await this.ensureDesk()
    } catch (error) {
      console.error('bonjour events', error)
    }
    try {
      await this.publishDeviceKey()
    } catch (error) {
      console.error('bonjour device key', error)
    }
    this.emit('bonjour:auth', await this.me())
    const win = this.liveWindow()
    win?.show()
    win?.focus()
  }

  login(): void {
    if (!this.serverUrl) return
    void this.openLogin()
  }

  private async openLogin(): Promise<void> {
    if (!this.serverUrl) return
    this.cancelLogin()
    const started = this.loginTx.start(this.serverUrl, Date.now())
    const loopback = await startAuthLoopback((callback) => this.finishLogin(callback))
    if (this.loginTx.activeState() !== started.state) {
      loopback.close()
      return
    }
    this.loopback = loopback
    const login = new URL(`${this.serverUrl}/auth/electron/start`)
    login.searchParams.set('state', started.state)
    login.searchParams.set('code_challenge', started.challenge)
    login.searchParams.set('code_challenge_method', 'S256')
    login.searchParams.set('loopback', loopback.url)
    void shell.openExternal(login.toString())
  }

  cancelLogin(): void {
    this.loginTx.invalidate()
    this.loopback?.close()
    this.loopback = null
  }

  private async finishLogin(callback: { code: string; state: string }): Promise<boolean> {
    if (!this.http || !this.serverUrl) return false
    const taken = this.loginTx.tryConsume({
      ...callback,
      origin: this.serverUrl,
      now: Date.now(),
      route: 'bonjour-auth',
    })
    if (taken.ok === false) return false
    try {
      const response = await fetch(`${taken.grant.origin}/auth/electron/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: callback.code,
          state: taken.grant.state,
          code_verifier: taken.grant.verifier,
        }),
      })
      if (!response.ok) return false
      const body = (await response.json()) as { token?: string }
      if (!body.token) return false
      const me = await this.http.query<BonjourMe>(body.token, 'account.me')
      if (!me?.userId) return false
      await this.handleAuthToken(body.token)
      this.loopback?.close()
      this.loopback = null
      return true
    } catch (error) {
      console.error('bonjour auth', error)
      return false
    }
  }

  logout(): void {
    this.cancelLogin()
    this.token = null
    persistToken(null)
    this.disconnectEvents()
    void this.ensureDesk()
    this.emit('bonjour:auth', null)
  }

  private require(): { token: string; http: TrpcHttp } {
    if (!this.token || !this.http) throw new Error('not signed in to Bonjour')
    return { token: this.token, http: this.http }
  }

  private requireDesk(): { secret: string; http: TrpcHttp } {
    if (!this.deskSecret || !this.http) throw new Error('bonjour invites are not ready')
    return { secret: this.deskSecret, http: this.http }
  }

  trackInviteCall(callId: string): void {
    this.inviteCallIds.add(callId)
  }

  private enqueueDesk<T>(task: () => Promise<T>): Promise<T> {
    const run = this.deskChain.then(task, task)
    this.deskChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async helloDesk(): Promise<void> {
    await this.enqueueDesk(async () => {
      if (!this.http) return
      const { publicB64 } = await this.identityMaterial()
      const result = await this.http.mutate<{ deskId: string; secret: string }>(
        this.token,
        'invites.hello',
        { devicePublicKey: publicB64 },
        this.deskSecret,
      )
      const secretChanged = result.secret !== this.deskSecret
      this.deskSecret = result.secret
      persistDesk(result.secret)
      if (secretChanged && (this.token || this.deskSecret)) this.openEvents()
    })
  }

  private async ensureDesk(): Promise<void> {
    try {
      await this.helloDesk()
    } catch (error) {
      console.error('bonjour invite desk', error)
    }
    if ((this.token || this.deskSecret) && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
      this.openEvents()
    }
  }

  private async identityMaterial(): Promise<{
    secret: Uint8Array
    publicKey: Uint8Array
    publicB64: string
  }> {
    const identity = await loadOrCreateIdentity()
    return {
      secret: identity.privateKey,
      publicKey: identity.publicKey,
      publicB64: Buffer.from(identity.publicKey).toString('base64'),
    }
  }

  private pinsPath(): string {
    return join(app.getPath('userData'), 'device-pins.json')
  }

  private loadPins(): void {
    try {
      if (!existsSync(this.pinsPath())) return
      this.deviceTrust.load(JSON.parse(readFileSync(this.pinsPath(), 'utf8')))
    } catch {
      /* a missing or unreadable pin file starts empty */
    }
  }

  private savePins(): void {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(this.pinsPath(), JSON.stringify(this.deviceTrust.export()), { mode: 0o600 })
  }

  deviceKeyHeld(peerId: string, encoded: string): boolean {
    return this.deviceTrust.holds(peerId, encoded)
  }

  confirmDeviceKey(
    peerId: string,
    encoded: string,
  ): Array<{ callId?: string; senderId?: string; signalType?: string; plain: PlainSignal }> | null {
    const key = this.deviceTrust.pending(peerId)
    if (!key || !this.deviceTrust.holds(peerId, encoded)) return null
    if (!this.deviceTrust.confirm(peerId)) return null
    this.savePins()
    return this.heldSignals.take(peerId, key)
  }

  private noteDeviceKey(peerId: string, encoded: unknown, verified = false): void {
    if (typeof encoded !== 'string') return
    const decision = verified
      ? this.deviceTrust.pinVerified(peerId, encoded)
        ? 'pinned'
        : 'invalid'
      : this.deviceTrust.observe(peerId, encoded)
    if (decision === 'held') this.heldSignals.drop(peerId)
    if (decision === 'pinned' || decision === 'held') this.savePins()
  }

  pinInviteCoordinator(url: string): void {
    const hash = url.split('#')[1]
    if (!hash) return
    const [roomId, , coordinator] = decodeURIComponent(hash).split('.')
    if (!roomId || !coordinator) return
    this.noteDeviceKey(`invite:${roomId}`, coordinator, true)
  }

  async publishDeviceKey(): Promise<void> {
    const { token, http } = this.require()
    const { publicB64 } = await this.identityMaterial()
    await http.mutate(token, 'account.setDevicePublicKey', { devicePublicKey: publicB64 })
  }

  async me(): Promise<BonjourMe | BonjourServerError> {
    if (!this.token || !this.http)
      return {
        error: BonjourServerErrorEnum.SERVER_UNAUTHORIZED,
      }
    try {
      return await this.http.query<BonjourMe>(this.token, 'account.me')
    } catch (error) {
      const err = error as unknown as { message?: string; cause?: { code?: string } }
      if (err.message?.includes('UNAUTHORIZED')) {
        return {
          error: BonjourServerErrorEnum.SERVER_UNAUTHORIZED,
        }
      }
      switch (err.cause?.code) {
        case 'UNAUTHORIZED':
          return {
            error: BonjourServerErrorEnum.SERVER_UNAUTHORIZED,
          }
        case 'EHOSTUNREACH':
          return {
            error: BonjourServerErrorEnum.SERVER_NOT_REACHABLE,
          }
        default:
          return {
            error: BonjourServerErrorEnum.SERVER_ERROR,
          }
      }
    }
  }

  async claimUsername(username: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'account.claimUsername', { username })
  }

  async setAcceptRequests(enabled: boolean): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'account.setAcceptRequests', { enabled })
  }

  async setAcceptCallJoins(enabled: boolean): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'account.setAcceptCallJoins', { enabled })
  }

  async contacts(): Promise<BonjourContact[]> {
    const { token, http } = this.require()
    const rows = await http.query<BonjourContact[]>(token, 'contacts.list')
    for (const row of rows) this.noteDeviceKey(row.userId, row.devicePublicKey)
    // INFO:
    // Sorted by presence, then username
    // First available, then busy, then offline
    return rows.sort((a, b) => {
      const presenceOrder = { available: 0, busy: 1, offline: 2 }
      const aPresence = presenceOrder[a.presence] ?? 3
      const bPresence = presenceOrder[b.presence] ?? 3
      if (aPresence !== bPresence) return aPresence - bPresence
      return (a.username ?? '').localeCompare(b.username ?? '')
    })
  }

  async incoming(): Promise<BonjourRequest[]> {
    const { token, http } = this.require()
    return http.query(token, 'contacts.incoming')
  }

  async outgoing(): Promise<BonjourRequest[]> {
    const { token, http } = this.require()
    return http.query(token, 'contacts.outgoing')
  }

  async request(username: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.request', { username })
  }

  async retract(requestId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.retract', { requestId })
  }

  async respond(requestId: string, action: 'accept' | 'decline'): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.respond', { requestId, action })
  }

  async ignore(requestId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.ignore', { requestId })
  }

  async unignore(userId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.unignore', { userId })
  }

  async ignored(): Promise<{ userId: string; username: string }[]> {
    const { token, http } = this.require()
    return http.query(token, 'contacts.ignored')
  }

  async removeContact(peerId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'contacts.remove', { peerId })
  }

  async lists(): Promise<BonjourList[]> {
    const { token, http } = this.require()
    return http.query(token, 'lists.list')
  }

  async createList(name: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'lists.create', { name })
  }

  async renameList(listId: string, name: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'lists.rename', { listId, name })
  }

  async deleteList(listId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'lists.delete', { listId })
  }

  async addListMember(listId: string, peerId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'lists.addMember', { listId, peerId })
  }

  async removeListMember(listId: string, peerId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'lists.removeMember', { listId, peerId })
  }

  async createInvite(): Promise<InviteCode> {
    const { secret, http } = this.requireDesk()
    return http.mutate(this.token, 'invites.create', {}, secret)
  }

  async listInvites(): Promise<InviteCode[]> {
    const { secret, http } = this.requireDesk()
    return http.query(this.token, 'invites.list', undefined, secret)
  }

  async revokeInvite(id: string): Promise<unknown> {
    const { secret, http } = this.requireDesk()
    return http.mutate(this.token, 'invites.revoke', { id }, secret)
  }

  async redeemInvite(token: string): Promise<InviteRedeemResult> {
    const { secret, http } = this.requireDesk()
    const result = await http.mutate<InviteRedeemResult>(
      this.token,
      'invites.redeem',
      { token },
      secret,
    )
    this.inviteCallIds.add(result.callId)
    this.noteDeviceKey(result.peer.userId, result.peer.devicePublicKey)
    return result
  }

  async startCall(peerId: string, kind: CallKind): Promise<{ callId: string }> {
    const { token, http } = this.require()
    return http.mutate(token, 'calls.start', { peerId, kind })
  }

  async acceptCall(callId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'calls.accept', { callId })
  }

  async rejectCall(callId: string): Promise<unknown> {
    const { token, http } = this.require()
    return http.mutate(token, 'calls.reject', { callId })
  }

  async hangup(callId: string): Promise<unknown> {
    if (this.inviteCallIds.has(callId)) {
      const { secret, http } = this.requireDesk()
      return http.mutate(null, 'invites.hangup', { callId }, secret)
    }
    const { token, http } = this.require()
    return http.mutate(token, 'calls.hangup', { callId })
  }

  async signal(
    callId: string,
    type: SignalType,
    peerPublicKey: string,
    payload: PlainSignal,
  ): Promise<unknown> {
    if (!this.deviceTrust.allows(peerPublicKey)) throw new Error('device key is not pinned')
    const recipientPublicKey = decodeDeviceKey(peerPublicKey)
    if (!recipientPublicKey) throw new Error('device key is not pinned')
    const identity = await this.identityMaterial()
    const ciphertext = encryptEnvelope({
      senderSecret: identity.secret,
      senderPublicKey: identity.publicKey,
      recipientPublicKey,
      callId,
      signalType: type,
      payload,
    })
    if (this.inviteCallIds.has(callId)) {
      const desk = this.requireDesk()
      return desk.http.mutate(null, 'invites.signal', { callId, type, ciphertext }, desk.secret)
    }
    const { token, http } = this.require()
    return http.mutate(token, 'calls.signal', { callId, type, ciphertext })
  }

  async decryptSignal(
    ciphertext: string,
    callId: string,
    signalType: string,
    senderId: string,
  ): Promise<PlainSignal | null> {
    const opened = await this.openSignal(ciphertext, callId, signalType, senderId)
    return opened.status === 'trusted' ? opened.plain : null
  }

  private async openSignal(
    ciphertext: string,
    callId: string,
    signalType: string,
    senderId: string,
  ) {
    const expected = decodeDeviceKey(this.deviceTrust.expected(senderId) ?? '')
    const pending = decodeDeviceKey(this.deviceTrust.pending(senderId) ?? '')
    const identity = await this.identityMaterial()
    return openIncomingSignal({
      expected,
      pending,
      decrypt: (senderKey) =>
        decryptEnvelope({
          recipientSecret: identity.secret,
          recipientPublicKey: identity.publicKey,
          expectedSenderPublicKey: senderKey,
          callId,
          signalType,
          ciphertextB64: ciphertext,
          seen: this.seenSignals,
        }) as PlainSignal,
    })
  }

  private async signalCiphertext(payload: BonjourEvent): Promise<string> {
    if (typeof payload.ciphertext === 'string' && payload.ciphertext.length > 0) {
      return payload.ciphertext
    }
    if (payload.ciphertextOmitted && typeof payload.id === 'string') {
      const callId = typeof payload.callId === 'string' ? payload.callId : ''
      if (this.inviteCallIds.has(callId) || !this.token) {
        const { secret, http } = this.requireDesk()
        const row = await http.query<{ ciphertext: string }>(
          null,
          'invites.getSignal',
          { id: payload.id },
          secret,
        )
        return row.ciphertext
      }
      const { token, http } = this.require()
      const row = await http.query<{ ciphertext: string }>(token, 'calls.getSignal', {
        id: payload.id,
      })
      return row.ciphertext
    }
    throw new Error('signal ciphertext missing')
  }

  private async dispatchEvent(payload: BonjourEvent): Promise<void> {
    if (payload.type === 'incoming-call') {
      this.noteDeviceKey(String(payload.fromUserId ?? ''), payload.devicePublicKey)
    }
    if (payload.type === 'invite-redeemed') {
      this.noteDeviceKey(String(payload.peerId ?? ''), payload.devicePublicKey)
    }
    if (payload.type === 'signal') {
      const callId = typeof payload.callId === 'string' ? payload.callId : ''
      const signalType = typeof payload.signalType === 'string' ? payload.signalType : ''
      const senderId = typeof payload.senderId === 'string' ? payload.senderId : ''
      try {
        const opened = await this.openSignal(
          await this.signalCiphertext(payload),
          callId,
          signalType,
          senderId,
        )
        if (opened.status === 'drop') return
        if (opened.status === 'held') {
          const key = this.deviceTrust.pending(senderId)
          if (!key) return
          const id = typeof payload.id === 'string' ? payload.id : `${callId}:${signalType}`
          this.heldSignals.hold({
            senderId,
            key,
            id,
            callId,
            signalType,
            plain: opened.plain,
          })
          return
        }
        payload.plain = opened.plain
      } catch {
        return
      }
    }
    this.emit('bonjour:event', payload)
  }

  setPresence(status: PresenceStatus): void {
    this.presence = status
    if (!this.token || !this.http) return
    void this.http.mutate(this.token, 'presence.heartbeat', { status }).catch(() => undefined)
  }

  private openEvents(): void {
    if (!this.serverUrl || (!this.token && !this.deskSecret)) return
    this.eventsGeneration += 1
    const generation = this.eventsGeneration
    this.clearEventsReconnect()
    this.ws?.close()
    this.ws = null
    const wsUrl = eventsWsUrl(this.serverUrl, { token: this.token, desk: this.deskSecret })
    const ws = new WebSocket(wsUrl)
    this.ws = ws
    ws.addEventListener('message', (event) => {
      if (generation !== this.eventsGeneration) return
      try {
        void this.dispatchEvent(JSON.parse(String(event.data)) as BonjourEvent)
      } catch (error) {
        console.error('bonjour event', error)
      }
    })
    const scheduleReconnect = (): void => {
      if (generation !== this.eventsGeneration) return
      if (this.ws === ws) this.ws = null
      this.clearEventsReconnect()
      this.eventsReconnect = setTimeout(() => {
        if (generation !== this.eventsGeneration || (!this.token && !this.deskSecret)) return
        this.openEvents()
      }, EVENTS_RECONNECT_MS)
    }
    ws.addEventListener('close', scheduleReconnect)
    ws.addEventListener('error', () => {
      if (generation !== this.eventsGeneration) return
      ws.close()
    })
    this.startHeartbeat()
  }

  private disconnectEvents(): void {
    this.eventsGeneration += 1
    this.clearEventsReconnect()
    this.stopHeartbeat()
    this.ws?.close()
    this.ws = null
  }

  private clearEventsReconnect(): void {
    if (this.eventsReconnect) clearTimeout(this.eventsReconnect)
    this.eventsReconnect = null
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeat = setInterval(() => {
      this.setPresence(this.presence === 'offline' ? 'available' : this.presence)
      void this.helloDesk().catch((error) => console.error('bonjour invite desk', error))
    }, 30_000)
    this.setPresence(this.presence === 'offline' ? 'available' : this.presence)
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
  }
}

export const bonjourClient = new BonjourClient()
