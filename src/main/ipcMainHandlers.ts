import type { SettingsData } from './stateKeeper'
import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { createCallOverlayWindow } from './callOverlay'
import { readSettings, settingsKeeper, settingsStore } from './stateKeeper'
import { validateMediaSettingsPatch } from '../shared/mediaSettings'
import { validateSettingsPatch } from './settingsPatch'
import {
  deleteCameraBackground,
  importCameraBackground,
  listCameraBackgrounds,
  loadCameraBackground,
} from './cameraBackgrounds'
import {
  isCallMainSender,
  isCallOverlaySender,
  parseCallMediaCommandRequest,
} from '../shared/callMedia'
import { isBackgroundId } from '../shared/mediaSettings'
import { OverlayBridge } from './sidecar/overlayBridge'
import { createAppSidecarManager } from './sidecar/sidecarManager'
import {
  displayPixelSize,
  lastShareSource,
  noteShareSurface,
  shareSurfaceFromFrame,
} from './screenPicker'
import type { OverlaySource } from './sidecar/protocol'
import { RemoteControlBridge, parseGrant } from './sidecar/remoteControlBridge'
import { capturedSidecarKeyToLocal, setLocalKeyCapture } from './sidecar/localKeyCapture'
import { DEFAULT_EMERGENCY_HOTKEY, isEmergencyHotkey } from '../shared/emergencyHotkey'
import { loadOrCreateIdentity } from './identityStore'
import {
  deleteBoard,
  exportBoardZip,
  importBoardZip,
  listBoards,
  loadBoard,
  readBlob,
  readHistorySnapshot,
  saveBoard,
  writeBlob,
  writeHistorySnapshot,
} from './boards/store'
import { isBoardDocument, isHistoryIndex } from '../shared/kiwiboard/schema'
import { isBlobHash, isBoardId } from '../shared/kiwiboard/types'
import { hasRoutableIpv6 } from './networkFamily'
import { bonjourClient } from './bonjour/client'
import { emitSettingsSaved } from './settingsBus'
import { isClosedStreamError } from './bonjour/trpc'
import { setHostAwake } from './hostAwake'
import { kiwiControl } from './control/server'
import type { KiwiControlResponse } from '../shared/kiwiControl'
import type { CallKind, PresenceStatus, SignalType } from './bonjour/types'

export const sidecarManager = createAppSidecarManager()
const overlayBridge = new OverlayBridge(sidecarManager)
const remoteControlBridge = new RemoteControlBridge(sidecarManager, () => sourceFromDisplay())

const sourceFromDisplay = (): OverlaySource => {
  const remembered = lastShareSource()
  if (remembered) return remembered
  const display = screen.getPrimaryDisplay()
  return {
    displayId: String(display.id),
    bounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
    },
    scaleFactor: display.scaleFactor,
    rotation: display.rotation,
  }
}

export const ipcMainHandlersInit = (): void => {
  let callOverlayWindow: BrowserWindow | null = null
  let callMainWindow: BrowserWindow | null = null
  let localCaptureTarget: Electron.WebContents | null = null
  overlayBridge.setShareSource(sourceFromDisplay())

  sidecarManager.on('captured-key', (payload) => {
    const wc = localCaptureTarget
    if (!wc || wc.isDestroyed()) return
    const event = capturedSidecarKeyToLocal(payload)
    if (!event) return
    wc.send('remoteControl:local-key', event)
  })
  let captureEpoch = 0
  let captureBlocked = false
  sidecarManager.on('remote-control-disabled', (event) => {
    captureEpoch += 1
    captureBlocked = true
    if (typeof event.generation === 'number' && Number.isFinite(event.generation)) {
      /* generation is owned by the sidecar; Electron only stops forwarding. */
    }
    const wc = localCaptureTarget
    localCaptureTarget = null
    if (wc && !wc.isDestroyed()) setLocalKeyCapture(wc, false)
  })
  sidecarManager.onStopped(() => {
    captureEpoch += 1
    captureBlocked = true
    const wc = localCaptureTarget
    localCaptureTarget = null
    if (wc && !wc.isDestroyed()) setLocalKeyCapture(wc, false)
  })
  screen.on('display-metrics-changed', () => {
    overlayBridge.setShareSource(sourceFromDisplay())
  })

  const fromCallOverlay = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
    isCallOverlaySender(event.sender.id, callOverlayWindow?.webContents.id)

  const fromCallMain = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
    isCallMainSender(event.sender.id, callMainWindow?.webContents.id)

  const fromMainSession = (event: Electron.IpcMainInvokeEvent): boolean => {
    if (fromCallOverlay(event)) return false
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return false
    if (callMainWindow) return fromCallMain(event)
    remoteControlBridge.setMainWindow(win)
    return true
  }

  void settingsKeeper().then((keeper) => {
    const hotkey = keeper.get().emergencyHotkey
    if (isEmergencyHotkey(hotkey)) remoteControlBridge.setHotkey(hotkey)
    else remoteControlBridge.setHotkey(DEFAULT_EMERGENCY_HOTKEY)
  })

  ipcMain.handle('toggleRemoteCursors', async (_, state) => {
    const source = sourceFromDisplay()
    overlayBridge.setShareSource(source)
    console.info('[share-surface] toggle cursors', {
      enabled: Boolean(state),
      windowShare: Boolean(source.windowShare),
      sourceId: source.sourceId ?? null,
      bounds: source.bounds,
      scaleFactor: source.scaleFactor,
    })
    await overlayBridge.toggle(Boolean(state))
  })
  ipcMain.handle('updateRemoteCursor', async (_, state): Promise<void> => {
    await overlayBridge.updateCursor(state)
  })
  ipcMain.handle('remoteCursorPing', async (_, cursorId): Promise<void> => {
    await overlayBridge.ping(cursorId)
  })
  ipcMain.handle('removeRemoteCursor', async (_, peerId): Promise<void> => {
    await overlayBridge.removeCursor(peerId)
  })
  ipcMain.handle('setCursorShareSource', async (_, source: OverlaySource | null): Promise<void> => {
    overlayBridge.setShareSource(source)
  })
  ipcMain.handle(
    'setShareDisplaySurface',
    async (
      _,
      reported: unknown,
      width: unknown,
      height: unknown,
    ): Promise<'monitor' | 'window' | 'browser' | null> => {
      const surface = typeof reported === 'string' ? reported : undefined
      const frame = {
        width: typeof width === 'number' && Number.isFinite(width) ? width : 0,
        height: typeof height === 'number' && Number.isFinite(height) ? height : 0,
      }
      if (reported === '' && frame.width <= 0 && frame.height <= 0) {
        setHostAwake('share', false)
        return null
      }
      const displays = screen.getAllDisplays().map((display) => {
        const dip = { width: display.bounds.width, height: display.bounds.height }
        return {
          id: display.id,
          bounds: display.bounds,
          scaleFactor: display.scaleFactor,
          dip,
          pixel: displayPixelSize(display.bounds, display.scaleFactor),
        }
      })
      const resolved = shareSurfaceFromFrame(
        surface,
        frame,
        displays.flatMap((display) => [display.dip, display.pixel]),
        process.platform !== 'linux',
      )
      const before = lastShareSource()
      console.info('[share-surface] classify', {
        reported: surface ?? null,
        frame,
        displays,
        resolved,
        rememberedBefore: before
          ? {
              sourceId: before.sourceId ?? null,
              windowShare: Boolean(before.windowShare),
              bounds: before.bounds,
              scaleFactor: before.scaleFactor,
            }
          : null,
      })
      if (!resolved) return null
      noteShareSurface(resolved)
      const after = sourceFromDisplay()
      overlayBridge.setShareSource(after)
      console.info('[share-surface] applied', {
        resolved,
        windowShare: Boolean(after.windowShare),
        sourceId: after.sourceId ?? null,
        bounds: after.bounds,
        scaleFactor: after.scaleFactor,
      })
      return resolved
    },
  )
  ipcMain.handle('getSidecarCapabilities', async () => sidecarManager.getCapabilities())
  ipcMain.handle('remoteControl:getCapabilities', async (event) => {
    if (!fromMainSession(event)) return sidecarManager.getCapabilities()
    if (sidecarManager.isStarted()) await sidecarManager.refreshCapabilities()
    return remoteControlBridge.getCapabilities()
  })
  ipcMain.handle('remoteControl:arm', async (event, grant) => {
    if (!fromMainSession(event)) throw new Error('unauthorized')
    const parsed = parseGrant(grant)
    if (!parsed) throw new Error('invalid grant')
    const record = grant && typeof grant === 'object' ? (grant as Record<string, unknown>) : {}
    const generation = typeof record.generation === 'number' ? record.generation : undefined
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId : undefined
    const peerId = typeof record.peerId === 'string' ? record.peerId : undefined
    await remoteControlBridge.arm({ ...parsed, generation, sessionId, peerId })
  })
  ipcMain.handle('remoteControl:disarm', async (event) => {
    if (!fromMainSession(event)) throw new Error('unauthorized')
    await remoteControlBridge.disarm()
  })
  ipcMain.handle('remoteControl:pointerMove', async (event, input) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.pointerMove(input)
  })
  ipcMain.handle('remoteControl:pointerButton', async (event, input) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.pointerButton(input)
  })
  ipcMain.handle('remoteControl:wheel', async (event, input) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.wheel(input)
  })
  ipcMain.handle('remoteControl:key', async (event, input) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.key(input)
  })
  ipcMain.handle('remoteControl:releaseAll', async (event) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.releaseAll()
  })
  ipcMain.handle('remoteControl:recheck', async (event) => {
    if (!fromMainSession(event)) return sidecarManager.getCapabilities()
    return remoteControlBridge.recheck()
  })
  ipcMain.handle('remoteControl:requestPermission', async (event, capability: unknown) => {
    if (!fromMainSession(event)) return
    await remoteControlBridge.requestPermission(capability === 'listen' ? 'listen' : 'post')
  })
  ipcMain.handle('remoteControl:setLocalCapture', async (event, enabled: boolean) => {
    if (!fromMainSession(event)) return
    const wc = event.sender
    if (!enabled) {
      captureBlocked = false
      if (localCaptureTarget === wc) localCaptureTarget = null
      if (sidecarManager.isStarted()) {
        await sidecarManager.send('keyboard-capture-disarm', {}).catch(() => undefined)
      }
      setLocalKeyCapture(wc, false)
      return
    }
    if (captureBlocked) {
      setLocalKeyCapture(wc, false)
      return
    }
    const epoch = captureEpoch
    localCaptureTarget = wc
    let sidecarOk = false
    if (sidecarManager.isStarted()) {
      try {
        const res = await sidecarManager.send('keyboard-capture-arm', {
          emergencyGeneration: remoteControlBridge.getEmergencyGeneration(),
        })
        const code =
          res.payload && typeof res.payload === 'object'
            ? (res.payload as { code?: unknown }).code
            : undefined
        if (res.type === 'error' && code === 'injecting') {
          if (epoch === captureEpoch && localCaptureTarget === wc) localCaptureTarget = null
          if (epoch === captureEpoch) setLocalKeyCapture(wc, false)
          return
        }
        sidecarOk = res.type === 'ok'
      } catch {
        sidecarOk = false
      }
    }
    if (epoch !== captureEpoch || captureBlocked) {
      if (sidecarManager.isStarted()) {
        await sidecarManager.send('keyboard-capture-disarm', {}).catch(() => undefined)
      }
      if (localCaptureTarget === wc) localCaptureTarget = null
      setLocalKeyCapture(wc, false)
      return
    }
    setLocalKeyCapture(wc, true, { forward: !sidecarOk })
  })
  const applySettingsSideEffects = async (
    settings: SettingsData,
    mediaOnly: boolean,
  ): Promise<void> => {
    emitSettingsSaved(settings)
    if (mediaOnly) return
    sidecarManager.setDebugLogs(Boolean(settings?.debugLogsEnabled))
    if (isEmergencyHotkey(settings?.emergencyHotkey)) {
      remoteControlBridge.setHotkey(settings.emergencyHotkey)
    }
    if (settings?.bonjourEnabled && settings?.bonjourServerUrl) {
      await bonjourClient.configured(String(settings.bonjourServerUrl))
    }
  }
  ipcMain.handle('updateSettings', async (_, settings): Promise<SettingsData> => {
    const validated = validateSettingsPatch(settings)
    if (!validated.ok) throw new Error(validated.error)
    const result = await settingsStore.replace({
      ...(await readSettings()),
      ...validated.patch,
    } as SettingsData)
    await applySettingsSideEffects(result.settings, false)
    return result.settings
  })
  ipcMain.handle('patchSettings', async (_, patch: unknown): Promise<SettingsData> => {
    const validated = validateSettingsPatch(patch)
    if (!validated.ok) throw new Error(validated.error)
    const result = await settingsStore.patch(validated.patch)
    await applySettingsSideEffects(result.settings, result.mediaOnly)
    return result.settings
  })
  ipcMain.handle('patchMediaSettings', async (_, patch: unknown): Promise<SettingsData> => {
    const validated = validateMediaSettingsPatch(patch)
    if (!validated.ok) throw new Error(validated.error)
    const result = await settingsStore.patchMedia(validated.patch)
    await applySettingsSideEffects(result.settings, true)
    return result.settings
  })
  ipcMain.handle('getSettings', async (): Promise<SettingsData> => {
    return readSettings()
  })
  ipcMain.handle('listCameraBackgrounds', async () => listCameraBackgrounds())
  ipcMain.handle('loadCameraBackground', async (_, backgroundId: unknown) => {
    if (!isBackgroundId(backgroundId)) return null
    return loadCameraBackground(backgroundId)
  })
  ipcMain.handle('importCameraBackground', async () => importCameraBackground())
  ipcMain.handle('deleteCameraBackground', async (_, backgroundId: unknown) => {
    if (!isBackgroundId(backgroundId)) throw new Error('invalid background id')
    await deleteCameraBackground(backgroundId)
  })
  ipcMain.handle('boards:list', async () => listBoards())
  ipcMain.handle('boards:load', async (_, boardId: unknown) => {
    if (!isBoardId(boardId)) throw new Error('invalid board id')
    try {
      return await loadBoard(boardId)
    } catch {
      return null
    }
  })
  ipcMain.handle('boards:save', async (_, payload: unknown) => {
    if (!payload || typeof payload !== 'object') throw new Error('invalid board save')
    const record = payload as { board?: unknown; yjsUpdate?: unknown; historyIndex?: unknown }
    if (!isBoardDocument(record.board)) throw new Error('invalid board')
    const yjsUpdate =
      record.yjsUpdate instanceof Uint8Array
        ? record.yjsUpdate
        : record.yjsUpdate instanceof ArrayBuffer
          ? new Uint8Array(record.yjsUpdate)
          : null
    const historyIndex = isHistoryIndex(record.historyIndex) ? record.historyIndex : undefined
    await saveBoard({ board: record.board, yjsUpdate, historyIndex })
  })
  ipcMain.handle('boards:delete', async (_, boardId: unknown) => {
    if (!isBoardId(boardId)) throw new Error('invalid board id')
    await deleteBoard(boardId)
  })
  ipcMain.handle('boards:writeBlob', async (_, boardId: unknown, hash: unknown, bytes: unknown) => {
    if (!isBoardId(boardId) || !isBlobHash(hash)) throw new Error('invalid blob write')
    const data =
      bytes instanceof Uint8Array
        ? bytes
        : bytes instanceof ArrayBuffer
          ? new Uint8Array(bytes)
          : null
    if (!data) throw new Error('invalid blob bytes')
    await writeBlob(boardId, hash, data)
  })
  ipcMain.handle('boards:readBlob', async (_, boardId: unknown, hash: unknown) => {
    if (!isBoardId(boardId) || !isBlobHash(hash)) return null
    return readBlob(boardId, hash)
  })
  ipcMain.handle(
    'boards:writeHistory',
    async (_, boardId: unknown, snapshotId: unknown, board: unknown) => {
      if (!isBoardId(boardId) || typeof snapshotId !== 'string' || !isBoardDocument(board)) {
        throw new Error('invalid history write')
      }
      await writeHistorySnapshot(boardId, snapshotId, board)
    },
  )
  ipcMain.handle('boards:readHistory', async (_, boardId: unknown, snapshotId: unknown) => {
    if (!isBoardId(boardId) || typeof snapshotId !== 'string') return null
    return readHistorySnapshot(boardId, snapshotId)
  })
  ipcMain.handle('boards:export', async (_, boardId: unknown) => {
    if (!isBoardId(boardId)) throw new Error('invalid board id')
    return exportBoardZip(boardId)
  })
  ipcMain.handle('boards:import', async (_, actorId: unknown) => {
    return importBoardZip(typeof actorId === 'string' ? actorId : 'local')
  })
  ipcMain.handle('getAppVersion', (): string => {
    return app.getVersion()
  })
  ipcMain.handle('hasRoutableIpv6', (): boolean => hasRoutableIpv6())
  ipcMain.handle('getDeviceIdentity', async () => {
    const identity = await loadOrCreateIdentity()
    return {
      publicKey: Buffer.from(identity.publicKey).toString('base64'),
      privateKey: Buffer.from(identity.privateKey).toString('base64'),
      fingerprint: identity.fingerprint,
    }
  })

  ipcMain.handle('toggleCallOverlay', async (event, open: boolean): Promise<void> => {
    callMainWindow = BrowserWindow.fromWebContents(event.sender)
    remoteControlBridge.setMainWindow(callMainWindow)
    if (open) {
      if (callOverlayWindow && !callOverlayWindow.isDestroyed()) {
        callOverlayWindow.show()
        callOverlayWindow.focus()
        callOverlayWindow.webContents.send('call-request-sync')
        return
      }
      callOverlayWindow = await createCallOverlayWindow()
      callOverlayWindow.on('closed', () => {
        callOverlayWindow = null
        callMainWindow?.webContents.send('callOverlayClosed')
      })
      return
    }
    if (callOverlayWindow && !callOverlayWindow.isDestroyed()) {
      callOverlayWindow.close()
    }
  })
  ipcMain.handle('setCallOverlayVisible', async (_, visible: boolean): Promise<void> => {
    if (!callOverlayWindow || callOverlayWindow.isDestroyed()) return
    if (visible) callOverlayWindow.showInactive()
    else callOverlayWindow.hide()
  })

  ipcMain.on('call-overlay-ready', (event) => {
    if (!fromCallOverlay(event)) return
    callMainWindow?.webContents.send('call-overlay-ready')
  })
  ipcMain.on('call-chat-send', (event, text: string) => {
    if (!fromCallOverlay(event)) return
    callMainWindow?.webContents.send('call-chat-send', text)
  })
  ipcMain.on('call-toggle-camera', (event) => {
    if (!fromCallOverlay(event)) return
    callMainWindow?.webContents.send('call-toggle-camera')
  })
  ipcMain.on('call-loop-answer', (event, sdp: unknown) => {
    if (!fromCallOverlay(event)) return
    callMainWindow?.webContents.send('call-loop-answer', sdp)
  })
  ipcMain.on('call-loop-ice', (event, candidate: unknown) => {
    if (fromCallOverlay(event)) {
      callMainWindow?.webContents.send('call-loop-ice', candidate)
      return
    }
    if (fromCallMain(event)) {
      callOverlayWindow?.webContents.send('call-loop-ice', candidate)
    }
  })
  ipcMain.on('call-loop-offer', (event, sdp: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-loop-offer', sdp)
  })
  ipcMain.on('call-chat', (event, messages: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-chat', messages)
  })
  ipcMain.on('call-peers', (event, peers: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-peers', peers)
  })
  ipcMain.on('call-camera-mids', (event, mids: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-camera-mids', mids)
  })
  ipcMain.on('call-media-command', (event, payload: unknown) => {
    if (!fromCallOverlay(event)) return
    const request = parseCallMediaCommandRequest(payload)
    if (!request) return
    callMainWindow?.webContents.send('call-media-command', request)
  })
  ipcMain.on('call-media-state', (event, state: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-media-state', state)
  })
  ipcMain.on('call-media-result', (event, result: unknown) => {
    if (!fromCallMain(event)) return
    callOverlayWindow?.webContents.send('call-media-result', result)
  })

  ipcMain.handle('bonjour:login', async () => {
    bonjourClient.login()
  })
  ipcMain.handle('bonjour:logout', async () => {
    bonjourClient.logout()
  })
  ipcMain.handle('bonjour:me', async () => bonjourClient.me())
  ipcMain.handle('bonjour:claimUsername', async (_, username: string) =>
    bonjourClient.claimUsername(username),
  )
  ipcMain.handle('bonjour:setAcceptRequests', async (_, enabled: boolean) =>
    bonjourClient.setAcceptRequests(enabled),
  )
  ipcMain.handle('bonjour:setAcceptCallJoins', async (_, enabled: boolean) =>
    bonjourClient.setAcceptCallJoins(enabled),
  )
  ipcMain.handle('bonjour:contacts', async () => bonjourClient.contacts())
  ipcMain.handle('bonjour:incoming', async () => bonjourClient.incoming())
  ipcMain.handle('bonjour:outgoing', async () => bonjourClient.outgoing())
  ipcMain.handle('bonjour:request', async (_, username: string) => bonjourClient.request(username))
  ipcMain.handle('bonjour:retract', async (_, requestId: string) =>
    bonjourClient.retract(requestId),
  )
  ipcMain.handle('bonjour:respond', async (_, requestId: string, action: 'accept' | 'decline') =>
    bonjourClient.respond(requestId, action),
  )
  ipcMain.handle('bonjour:ignore', async (_, requestId: string) => bonjourClient.ignore(requestId))
  ipcMain.handle('bonjour:unignore', async (_, userId: string) => bonjourClient.unignore(userId))
  ipcMain.handle('bonjour:ignored', async () => bonjourClient.ignored())
  ipcMain.handle('bonjour:removeContact', async (_, peerId: string) =>
    bonjourClient.removeContact(peerId),
  )
  ipcMain.handle('bonjour:lists', async () => bonjourClient.lists())
  ipcMain.handle('bonjour:createList', async (_, name: string) => bonjourClient.createList(name))
  ipcMain.handle('bonjour:renameList', async (_, listId: string, name: string) =>
    bonjourClient.renameList(listId, name),
  )
  ipcMain.handle('bonjour:deleteList', async (_, listId: string) =>
    bonjourClient.deleteList(listId),
  )
  ipcMain.handle('bonjour:addListMember', async (_, listId: string, peerId: string) =>
    bonjourClient.addListMember(listId, peerId),
  )
  ipcMain.handle('bonjour:removeListMember', async (_, listId: string, peerId: string) =>
    bonjourClient.removeListMember(listId, peerId),
  )
  ipcMain.handle('bonjour:createInvite', async () => bonjourClient.createInvite())
  ipcMain.handle('bonjour:listInvites', async () => bonjourClient.listInvites())
  ipcMain.handle('bonjour:revokeInvite', async (_, id: string) => bonjourClient.revokeInvite(id))
  ipcMain.handle('bonjour:redeemInvite', async (_, token: string) =>
    bonjourClient.redeemInvite(token),
  )
  ipcMain.handle('bonjour:trackInviteCall', async (_, callId: string) => {
    bonjourClient.trackInviteCall(callId)
  })
  ipcMain.handle('bonjour:startCall', async (_, peerId: string, kind: CallKind) =>
    bonjourClient.startCall(peerId, kind),
  )
  ipcMain.handle('bonjour:acceptCall', async (_, callId: string) =>
    bonjourClient.acceptCall(callId),
  )
  ipcMain.handle('bonjour:rejectCall', async (_, callId: string) =>
    bonjourClient.rejectCall(callId),
  )
  ipcMain.handle('bonjour:hangup', async (_, callId: string) => bonjourClient.hangup(callId))
  ipcMain.handle('bonjour:deviceKeyHeld', async (_, peerId: string, encoded: string) =>
    bonjourClient.deviceKeyHeld(peerId, encoded),
  )
  ipcMain.handle('bonjour:confirmDeviceKey', async (_, peerId: string, encoded: string) =>
    bonjourClient.confirmDeviceKey(peerId, encoded),
  )
  ipcMain.handle(
    'bonjour:signal',
    async (_, callId: string, type: SignalType, peerPublicKey: string, payload: unknown) => {
      try {
        return await bonjourClient.signal(callId, type, peerPublicKey, payload as never)
      } catch (error) {
        if (isClosedStreamError(error)) return
        throw error
      }
    },
  )
  ipcMain.handle('bonjour:setPresence', async (_, status: PresenceStatus) => {
    bonjourClient.setPresence(status)
  })
  ipcMain.on('kiwi:command-result', (_event, result: KiwiControlResponse & { id: number }) => {
    kiwiControl.resolveRenderer(result.id, result)
  })
  ipcMain.handle('hooks:run', async (_, event: unknown, context: unknown) => {
    if (typeof event !== 'string') throw new Error('invalid hook event')
    const payload =
      context && typeof context === 'object' && !Array.isArray(context)
        ? (context as Record<string, unknown>)
        : {}
    return kiwiControl.runHooks(event, payload)
  })
}
