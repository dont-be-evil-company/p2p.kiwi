import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { awarenessUser, publishPointer, readRemotePointers } from './presence'

describe('board presence helpers', () => {
  it('reads remote canvas pointers and ignores the local client', () => {
    const doc = new Y.Doc()
    const local = new Awareness(doc)
    const remoteDoc = new Y.Doc()
    const remote = new Awareness(remoteDoc)
    local.setLocalStateField('user', awarenessUser({ id: 'a', name: 'Ada', color: '#112233' }))
    remote.setLocalStateField(
      'user',
      awarenessUser({ id: 'b', name: 'Bea', color: '#abcdef', foregroundColor: '#ffffff' }),
    )
    publishPointer(remote, { surface: 'canvas', id: 'canvas-1', x: 12, y: 34 })
    local.setLocalState({
      ...local.getLocalState(),
      ...remote.getLocalState(),
    })
    // Simulate a second client by writing into the local awareness map through a remote update path:
    const states = local.getStates()
    states.set(remote.clientID, remote.getLocalState() ?? {})
    const pointers = readRemotePointers(local, 'canvas', 'canvas-1')
    expect(pointers).toHaveLength(1)
    expect(pointers[0]).toMatchObject({ name: 'Bea', x: 12, y: 34, color: '#abcdef' })
    expect(readRemotePointers(local, 'doc', 'canvas-1')).toHaveLength(0)
    local.destroy()
    remote.destroy()
    doc.destroy()
    remoteDoc.destroy()
  })
})
