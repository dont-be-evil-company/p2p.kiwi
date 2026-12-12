import type { UpdateState } from '../../shared/updates'
import { L } from './translations'

export const updateStatusText = (state: UpdateState | null): string | null => {
  if (!state || state.status === 'idle' || state.status === 'available') return null
  if (state.message === 'unsupported') return L.update_unsupported()
  if (state.message === 'unpackaged') return L.update_unpackaged()
  if (state.status === 'checking') return L.update_checking()
  if (state.status === 'downloading') {
    return L.update_downloading({ percent: Math.round(state.percent ?? 0) })
  }
  if (state.status === 'not-available') return L.update_not_available()
  if (state.status === 'downloaded' && state.version)
    return L.update_ready({ version: state.version })
  if (state.status === 'error') return state.message || L.update_failed()
  return null
}
