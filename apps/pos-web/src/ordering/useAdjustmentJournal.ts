import { useEffect, useRef, useState } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** A new authenticated client must discard the old prompt even for the same employee. */
export function useOrderingOwnerKey({ client, factory }: OrderingEntryPort) {
  const [owner, setOwner] = useState({ client, factory, revision: 0 })
  if (owner.client !== client || owner.factory !== factory) setOwner({ client, factory, revision: owner.revision + 1 })
  return owner.revision
}

export function useAdjustmentFormKey(port: OrderingEntryPort, detail: SessionDetail | null) {
  const owner = useOrderingOwnerKey(port)
  return JSON.stringify([owner, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])
}

type Journal<T> = { load: () => Promise<T | null>; add: (command: T) => Promise<void>; clear: (id: string, expected?: T) => Promise<void> }

/** One form owns its pending request and the lifetime of its current action. Only reads get a deadline. */
export function useAdjustmentJournal<T>(journal: Journal<T>) {
  const [revision, setRevision] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [pending, setPending] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)

  useEffect(() => {
    const owner = new AbortController()
    void boundedRead(owner.signal, journal.load).then(intent => {
      if (owner.signal.aborted) return
      setPending(intent)
      setPhase('ready')
    }).catch(() => { if (!owner.signal.aborted) setPhase('failed') })
    return () => { owner.abort(); active.current?.abort() }
  }, [journal, revision])

  function reload() {
    if (phase !== 'failed' || active.current) return
    setPhase('loading')
    setRevision(value => value + 1)
  }
  function begin() {
    if (active.current || phase !== 'ready') return
    active.current = new AbortController()
    setBusy(true)
    return active.current.signal
  }
  function finish(signal: AbortSignal) {
    if (active.current?.signal !== signal) return
    active.current = null
    if (!signal.aborted) setBusy(false)
  }
  async function reserve(intent: T, signal: AbortSignal) {
    try {
      await journal.add(intent)
    } catch {
      // A concurrent tab may already own the slot. Reading it never authorizes a POST.
      const existing = await boundedRead(signal, journal.load).catch(() => null)
      signal.throwIfAborted()
      if (existing) setPending(existing)
      else setPhase('failed')
      throw new Error('Adjustment reservation unavailable.')
    }
    signal.throwIfAborted()
    setPending(intent)
  }
  // A tab can replace a saved intent between a status check and an explicit PIN retry.
  async function verifyPending(expected: T, signal: AbortSignal) {
    const current = await boundedRead(signal, journal.load).catch(() => null)
    signal.throwIfAborted()
    if (current && JSON.stringify(current) === JSON.stringify(expected)) return true
    setPhase('failed')
    return false
  }
  async function clear(id: string, signal: AbortSignal, expected?: T) {
    signal.throwIfAborted()
    await journal.clear(id, expected)
    signal.throwIfAborted()
    setPending(null)
  }
  return { loaded: phase === 'ready', failed: phase === 'failed', pending, busy, reload, begin, finish, reserve, clear, verifyPending }
}
