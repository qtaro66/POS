import { useEffect, useState } from 'react'
import type { StoreLifecycleState } from '../api/storeLifecycleContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { boundedRead } from './systemReadDeadline.ts'

type Observation =
  | { phase: 'loading'; initial: boolean }
  | { phase: 'ready'; state: StoreLifecycleState | null }
  | { phase: 'unavailable' }

/** Only the latest current-store GET can enable a new operation. A saved command result may be historical. */
export function useStoreCurrent(read: NonNullable<OrderingReadClient['storeLifecycleCurrent']>) {
  const [view, setView] = useState<Observation>({ phase: 'loading', initial: true })
  useEffect(() => {
    if (view.phase !== 'loading') return
    const owner = new AbortController()
    function publish(next: Observation) {
      if (!owner.signal.aborted) setView(current => current === view ? next : current)
    }
    void boundedRead(owner.signal, read).then(result => {
      if (owner.signal.aborted) return
      if (result.kind === 'ok') publish({ phase: 'ready', state: result.value })
      else if (result.kind === 'notFound') publish({ phase: 'ready', state: null })
      else publish({ phase: 'unavailable' })
    }).catch(() => publish({ phase: 'unavailable' }))
    return () => owner.abort()
  }, [read, view])

  return {
    phase: view.phase,
    state: view.phase === 'ready' ? view.state : null,
    refreshing: view.phase === 'loading' && !view.initial,
    refreshCurrent: () => setView({ phase: 'loading', initial: false }),
    acceptCurrent: (state: StoreLifecycleState) => setView({ phase: 'ready', state }),
  }
}
